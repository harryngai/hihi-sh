/**
 * ---
 * name: agy
 * description: Use the official Antigravity CLI as a Pi provider and delegation tool.
 * version: "2.0.1"
 * updated: "2026.12.29"
 * ---
 */

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import {
	createAssistantMessageEventStream,
	type AssistantMessage,
	type Message,
	type TextContent,
	type ThinkingContent,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext, ProviderConfig } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const DEFAULT_TIMEOUT_SECONDS = 300;
const MAX_TIMEOUT_SECONDS = 1800;
const MAX_RESPONSE_CHARS = 24000;
const MAX_STDERR_CHARS = 2000;
const MAX_STEP_SUMMARY = 20;
const UPDATE_THROTTLE_MS = 800;
const MODELS_TIMEOUT_MS = 15000;
const MODEL_CACHE_TTL_MS = 60 * 60 * 1000;
const MAX_RECAP_CHARS = 12000;
const MAX_STORED_STEPS = 100;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;
const CONVERSATION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const ZERO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const RESET_ENTRY = "agy-state";
const LOST_CONVERSATION = "agy-conversation-lost";
const RETRYABLE_ERROR_RE =
	/overloaded|server_busy|currently busy|high demand|at capacity|admission ceiling|rate.?limit|too many requests|throttling|(?<![a-z0-9])(?:429|500|502|503|504|520|524|525)(?![a-z0-9])|unavailable|server.?error|internal.?error|api_error|upstream|stream|network.?error|connection|other side closed|fetch failed|getaddrinfo|ECONN|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|socket|timed? out|timeout|terminated|ended without|empty response|disconnected|cut short|before it was complete|canceled|retry|ResourceExhausted|usage_unavailable|user_unavailable/i;

type AgyMode = "plan" | "execute";

interface AgyUsage {
	input_tokens?: number;
	output_tokens?: number;
	thinking_tokens?: number;
	cache_read_tokens?: number;
	total_tokens?: number;
}

interface AgyStep {
	index: number;
	type: string;
	state: string;
	duration_seconds?: number;
	tool_name?: string;
	tool_summary?: string;
	tokens?: number;
}

interface AgyResult {
	status?: string;
	response?: string;
	conversation_id?: string;
	duration_seconds?: number;
	num_turns?: number;
	usage?: AgyUsage;
	error?: string;
}

interface AgyRunOutcome {
	text: string;
	isError: boolean;
	details: {
		mode: AgyMode;
		exitCode: number | null;
		status: string;
		conversation_id?: string;
		duration_seconds?: number;
		num_turns?: number;
		usage?: AgyUsage;
		steps: AgyStep[];
		response?: string;
		error?: string;
	};
}

function findAgyBinary(): string | undefined {
	if (process.env.HIHI_AGY_SUBPROCESS === "1") return undefined;
	const candidates = ["/usr/local/bin/agy"];
	for (const dir of (process.env.PATH || "").split(path.delimiter)) {
		if (dir) candidates.push(path.join(dir, "agy"));
	}
	for (const candidate of candidates) {
		try {
			fs.accessSync(candidate, fs.constants.X_OK);
			return candidate;
		} catch {
			// Try next candidate
		}
	}
	return undefined;
}

function appendAgyUsage(modelName: string, usage: AgyUsage) {
	const input = typeof usage.input_tokens === "number" ? usage.input_tokens : 0;
	const output = typeof usage.output_tokens === "number" ? usage.output_tokens : 0;
	const cacheRead = typeof usage.cache_read_tokens === "number" ? usage.cache_read_tokens : 0;
	const thinking = typeof usage.thinking_tokens === "number" ? usage.thinking_tokens : 0;
	const total = typeof usage.total_tokens === "number" ? usage.total_tokens : input + output + cacheRead;
	if (total === 0) return;

	const project = process.env.HIHI_PROJECT?.trim() || path.basename(process.cwd()) || "unknown";
	const line = `${JSON.stringify({
		ts: new Date().toISOString(),
		project,
		source: "agy",
		provider: "agy",
		model: modelName || "default",
		input,
		output,
		cache_read: cacheRead,
		cache_write: 0,
		thinking,
		total,
		cost: 0,
	})}\n`;

	const targets = [path.join(process.cwd(), ".hihi", "usage.jsonl")];
	const globalDir = process.env.HIHI_USAGE_DIR?.trim();
	if (globalDir) targets.unshift(path.join(globalDir, "usage.jsonl"));

	for (const filePath of targets) {
		try {
			fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
			fs.appendFileSync(filePath, line, { encoding: "utf8", mode: 0o600 });
		} catch {
			// Ignore logging errors so delegation still returns normally
		}
	}
}

function truncateText(text: string, limit: number): string {
	if (text.length <= limit) return text;
	return `${text.slice(0, limit)}\n\n[truncated ${text.length - limit} chars]`;
}

function fmtDur(seconds?: number): string {
	if (typeof seconds !== "number" || !Number.isFinite(seconds)) return "";
	return seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`;
}

function safeLabel(value: unknown): string {
	return typeof value === "string" ? value.replace(/[^A-Za-z0-9_. :/-]/g, "").slice(0, 100).trim() : "";
}

function extractToolSummary(toolInfo: Record<string, unknown> | undefined): string | undefined {
	if (!toolInfo) return undefined;
	const params = toolInfo.parameters;
	if (!params || typeof params !== "object" || Array.isArray(params)) return undefined;
	const p = params as Record<string, unknown>;
	const preferredKeys = [
		"toolSummary",
		"CommandLine",
		"Path",
		"AbsolutePath",
		"TargetFile",
		"Query",
		"Url",
		"SearchPath",
		"DirectoryPath",
		"Prompt",
		"Description",
	];
	let raw = "";
	for (const key of preferredKeys) {
		if (typeof p[key] === "string" && p[key].trim()) {
			raw = p[key];
			break;
		}
	}
	if (!raw) {
		for (const val of Object.values(p)) {
			if (typeof val === "string" && val.trim()) {
				raw = val;
				break;
			}
		}
	}
	if (!raw) return undefined;
	const oneLine = raw.replace(/\s+/g, " ").trim();
	return oneLine.length > 120 ? `${oneLine.slice(0, 117)}...` : oneLine;
}

function formatStepsSummary(steps: AgyStep[]): string {
	const interesting = steps.filter((s) => s.type !== "user_input");
	if (!interesting.length) return "";
	const tail = interesting.slice(-MAX_STEP_SUMMARY);
	const parts = tail.map((s) => {
		const dur = fmtDur(s.duration_seconds);
		const label = s.tool_name || s.type;
		return `#${s.index} ${label}${dur ? ` (${dur})` : ""}`;
	});
	const prefix = interesting.length > tail.length ? `... (${interesting.length - tail.length} earlier), ` : "";
	return `steps: ${prefix}${parts.join(" -> ")}`;
}

function formatResult(res: AgyResult, fallbackText: string, steps: AgyStep[]): string {
	const lines: string[] = [];
	const meta: string[] = [];
	if (res.status) meta.push(`status: ${res.status}`);
	if (res.conversation_id) meta.push(`conversation_id: ${res.conversation_id}`);
	if (typeof res.num_turns === "number") meta.push(`turns: ${res.num_turns}`);
	const dur = fmtDur(res.duration_seconds);
	if (dur) meta.push(`time: ${dur}`);
	if (typeof res.usage?.total_tokens === "number") meta.push(`tokens: ${res.usage.total_tokens}`);
	if (meta.length) lines.push(meta.join(" | "));
	const stepsLine = formatStepsSummary(steps);
	if (stepsLine) lines.push(stepsLine);
	if (res.error) lines.push(`error: ${res.error}`);
	const body = (res.response ?? fallbackText).trim();
	if (body) {
		lines.push("", truncateText(body, MAX_RESPONSE_CHARS));
	}
	return lines.join("\n").trim() || "No response returned from agy.";
}

function listAgyModels(agyBin: string, signal?: AbortSignal): Promise<{ text: string; isError: boolean }> {
	return new Promise((resolve) => {
		const child = spawn(agyBin, ["models"], {
			stdio: ["ignore", "pipe", "pipe"],
			env: { ...process.env, HIHI_AGY_SUBPROCESS: "1" },
		});
		let stdout = "";
		let stderr = "";
		let settled = false;
		const timer = setTimeout(() => {
			if (!settled) {
				try {
					child.kill("SIGKILL");
				} catch {
					// Already exited
				}
			}
		}, MODELS_TIMEOUT_MS);
		timer.unref?.();

		const onAbort = () => {
			try {
				child.kill("SIGKILL");
			} catch {
				// Already exited
			}
		};
		if (signal?.aborted) onAbort();
		else signal?.addEventListener("abort", onAbort, { once: true });

		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (c: string) => {
			if (stdout.length + c.length > 512 * 1024) {
				try {
					child.kill("SIGKILL");
				} catch {
					// Already exited
				}
			} else {
				stdout += c;
			}
		});
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (c: string) => {
			stderr = (stderr + c).slice(-MAX_STDERR_CHARS);
		});

		const done = (code: number | null, err?: Error) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			signal?.removeEventListener("abort", onAbort);
			if (err) {
				resolve({ text: `Failed to list agy models: ${err.message}`, isError: true });
				return;
			}
			const clean = stdout
				.split("\n")
				.map((line) => {
					const idx = line.lastIndexOf("\r");
					return (idx === -1 ? line : line.slice(idx + 1)).trim();
				})
				.filter(Boolean)
				.join("\n");
			if (code !== 0) {
				const msg = [clean, stderr.trim()].filter(Boolean).join("\n") || `agy models exited with code ${code}`;
				resolve({ text: msg, isError: true });
				return;
			}
			resolve({
				text: clean || "No models returned by agy models.",
				isError: false,
			});
		};
		child.on("error", (err) => done(null, err));
		child.on("close", (code) => done(code));
	});
}

function runAgy(
	agyBin: string,
	opts: {
		prompt: string;
		mode: AgyMode;
		conversation_id?: string;
		model?: string;
		timeout_seconds: number;
		signal?: AbortSignal;
		cwd?: string;
		providerTurn?: boolean;
		onText?: (delta: string) => void;
		onStep?: (step: AgyStep) => void;
		onEvent?: (event: Record<string, unknown>) => void | Promise<void>;
		onProgress?: (summary: string, conversationId?: string, steps?: AgyStep[]) => void;
	},
): Promise<AgyRunOutcome> {
	const args = ["-p", opts.prompt, "--output-format", "stream-json"];
	if (opts.providerTurn) args.push("--disable-slash-commands");
	if (opts.mode === "plan") {
		args.push("--mode", "plan");
	} else {
		args.push("--dangerously-skip-permissions");
	}
	if (opts.conversation_id) args.push("--conversation", opts.conversation_id);
	if (opts.model) args.push("--model", opts.model);
	args.push("--print-timeout", `${opts.timeout_seconds}s`);

	return new Promise((resolve) => {
		const child = spawn(agyBin, args, {
			stdio: ["ignore", "pipe", "pipe"],
			cwd: opts.cwd,
			env: { ...process.env, HIHI_AGY_SUBPROCESS: "1" },
		});

		let stderrTail = "";
		let streamedText = "";
		let sawResult = false;
		let lastUpdateAt = 0;
		const finalResult: AgyResult = {};
		const stepMap = new Map<number, AgyStep>();
		let settled = false;
		let killTimer: ReturnType<typeof setTimeout> | undefined;

		const getSteps = () => Array.from(stepMap.values()).sort((a, b) => a.index - b.index);

		const emitProgress = (summary: string, force = false) => {
			if (!opts.onProgress) return;
			const now = Date.now();
			if (!force && now - lastUpdateAt < UPDATE_THROTTLE_MS) return;
			lastUpdateAt = now;
			opts.onProgress(summary, finalResult.conversation_id, getSteps());
		};

		const stopChild = () => {
			if (child.killed || settled) return;
			try {
				child.kill("SIGTERM");
			} catch {
				return;
			}
			killTimer = setTimeout(() => {
				if (!settled) {
					try {
						child.kill("SIGKILL");
					} catch {
						// Process already exited
					}
				}
			}, 3000);
			killTimer.unref?.();
		};

		const deadline = setTimeout(stopChild, (opts.timeout_seconds + 5) * 1000);
		deadline.unref?.();
		const onAbort = () => stopChild();
		if (opts.signal?.aborted) {
			stopChild();
		} else {
			opts.signal?.addEventListener("abort", onAbort, { once: true });
		}

		const addText = (delta: string) => {
			streamedText += delta;
			opts.onText?.(delta);
		};

		const handleLine = async (line: string) => {
			const trimmed = line.trim();
			if (!trimmed) return;
			let evt: Record<string, unknown>;
			try {
				evt = JSON.parse(trimmed) as Record<string, unknown>;
			} catch {
				return;
			}
			if (!evt || typeof evt !== "object" || Array.isArray(evt)) return;
			if (typeof evt.conversation_id === "string" && CONVERSATION_ID.test(evt.conversation_id)) {
				finalResult.conversation_id = evt.conversation_id;
			}
			if (evt.event === "step_update" && evt.step_update && typeof evt.step_update === "object") {
				const su = evt.step_update as Record<string, unknown>;
				if (typeof su.conversation_id === "string" && CONVERSATION_ID.test(su.conversation_id)) {
					finalResult.conversation_id = su.conversation_id;
				}
				const idx = typeof su.step_index === "number" ? su.step_index : undefined;
				const stepType = safeLabel(su.step_type) || "step";
				const stepState = safeLabel(su.state);
				const stepDur = typeof su.duration_seconds === "number" ? su.duration_seconds : undefined;
				const toolInfo =
					su.tool_info && typeof su.tool_info === "object" && !Array.isArray(su.tool_info)
						? (su.tool_info as Record<string, unknown>)
						: undefined;
				const toolName = safeLabel(su.tool_name) || safeLabel(toolInfo?.name) || undefined;
				const toolSummary = extractToolSummary(toolInfo);
				const stepUsage =
					su.usage && typeof su.usage === "object" && !Array.isArray(su.usage)
						? (su.usage as Record<string, unknown>)
						: undefined;
				const stepTokens = typeof stepUsage?.total_tokens === "number" ? stepUsage.total_tokens : undefined;
				let stepRecord: AgyStep | undefined;
				if (idx !== undefined) {
					const prev = stepMap.get(idx);
					stepRecord = {
						index: idx,
						type: stepType || prev?.type || "step",
						state: stepState || prev?.state || "",
						duration_seconds: stepDur ?? prev?.duration_seconds,
						tool_name: toolName ?? prev?.tool_name,
						tool_summary: toolSummary ?? prev?.tool_summary,
						tokens: stepTokens ?? prev?.tokens,
					};
					stepMap.set(idx, stepRecord);
				}
				const isResponseStep = /^(?:agent_response|assistant(?:_message)?|response|model_response|text|output)$/i.test(stepType);
				if (stepState !== "DONE" && typeof su.text_delta === "string" && isResponseStep) {
					addText(su.text_delta);
				} else if (stepRecord && stepType !== "user_input" && !isResponseStep && (stepState === "DONE" || toolName)) {
					opts.onStep?.(stepRecord);
				}
				if (toolName) {
					await opts.onEvent?.({ event: "step_update", index: idx, tool_name: toolName, state: stepState });
				}
				if (stepType !== "user_input") {
					const dur = fmtDur(stepDur);
					const label = toolName || stepType;
					emitProgress(
						`agy (${opts.mode}) step #${idx ?? "?"} ${label}${stepState ? ` (${stepState}${dur ? ` ${dur}` : ""})` : ""}`,
						stepState === "DONE",
					);
				}
				return;
			}
			if (evt.event === "result" && evt.result && typeof evt.result === "object") {
				const r = evt.result as Record<string, unknown>;
				sawResult = true;
				if (typeof r.conversation_id === "string" && CONVERSATION_ID.test(r.conversation_id)) {
					finalResult.conversation_id = r.conversation_id;
				}
				if (typeof r.response === "string") finalResult.response = r.response;
				if (typeof r.status === "string") finalResult.status = r.status;
				if (typeof r.error === "string") finalResult.error = r.error;
				if (typeof r.duration_seconds === "number") finalResult.duration_seconds = r.duration_seconds;
				if (typeof r.num_turns === "number") finalResult.num_turns = r.num_turns;
				if (r.usage && typeof r.usage === "object") finalResult.usage = r.usage as AgyUsage;
				await opts.onEvent?.({ event: "result", status: finalResult.status });
				return;
			}
			if (typeof evt.response === "string") {
				sawResult = true;
				finalResult.response = evt.response;
			}
			if (typeof evt.status === "string") finalResult.status = evt.status;
			if (typeof evt.error === "string") finalResult.error = evt.error;
			if (typeof evt.duration_seconds === "number") finalResult.duration_seconds = evt.duration_seconds;
			if (typeof evt.num_turns === "number") finalResult.num_turns = evt.num_turns;
			if (evt.usage && typeof evt.usage === "object") finalResult.usage = evt.usage as AgyUsage;
		};

		const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
		let parserFailed = false;
		const parsing = (async () => {
			for await (const line of lines) {
				if (opts.signal?.aborted) break;
				await handleLine(line);
			}
		})().catch(() => {
			parserFailed = true;
			stopChild();
		});

		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (chunk: string) => {
			stderrTail = (stderrTail + chunk).slice(-MAX_STDERR_CHARS);
		});

		let spawnError: Error | undefined;
		const finish = async (code: number | null) => {
			await parsing;
			settled = true;
			if (killTimer) clearTimeout(killTimer);
			opts.signal?.removeEventListener("abort", onAbort);
			clearTimeout(deadline);
			const steps = getSteps();

			if (opts.signal?.aborted) {
				resolve({
					text: "status: CANCELED\nagy task was interrupted.",
					isError: true,
					details: {
						mode: opts.mode,
						exitCode: code,
						status: "CANCELED",
						conversation_id: finalResult.conversation_id,
						steps,
					},
				});
				return;
			}
			if (spawnError) {
				resolve({
					text: `Failed to run agy: ${spawnError.message}`,
					isError: true,
					details: { mode: opts.mode, exitCode: null, status: "ERROR", steps },
				});
				return;
			}

			if (parserFailed || !sawResult) finalResult.error ||= "agy did not produce a complete result.";
			const ok = code === 0 && sawResult && !parserFailed && !finalResult.error &&
				(!finalResult.status || finalResult.status === "SUCCESS");
			if (finalResult.usage && !opts.providerTurn) {
				appendAgyUsage(opts.model || "default", finalResult.usage);
			}
			const cleanBody = (finalResult.response ?? streamedText).trim();
			let text = formatResult(finalResult, streamedText, steps);
			if (!ok && stderrTail.trim()) {
				text = `${text}\n\nstderr:\n${stderrTail.trim()}`;
			}
			resolve({
				text,
				isError: !ok,
				details: {
					mode: opts.mode,
					exitCode: code,
					status: ok ? "SUCCESS" : finalResult.status && finalResult.status !== "SUCCESS" ? finalResult.status : "ERROR",
					conversation_id: finalResult.conversation_id,
					duration_seconds: finalResult.duration_seconds,
					num_turns: finalResult.num_turns,
					usage: finalResult.usage,
					steps,
					...(cleanBody ? { response: opts.providerTurn ? cleanBody : truncateText(cleanBody, MAX_RESPONSE_CHARS) } : {}),
					...(finalResult.error ? { error: finalResult.error } : {}),
				},
			});
		};

		child.on("error", (err) => { spawnError = err; });
		child.on("close", (code) => void finish(code));
	});
}

interface AgySavedDefaults {
	mode?: AgyMode;
	model?: string;
	timeoutSeconds?: number;
}

interface PiSettingsShape {
	defaultProvider?: string;
	defaultModel?: string;
	agy?: AgySavedDefaults;
	[key: string]: unknown;
}

function userSettingsPath(): string {
	const agentDir = process.env.PI_CODING_AGENT_DIR || path.join(process.env.HOME || "", ".pi", "agent");
	return path.join(agentDir, "settings.json");
}

function readJsonFile<T>(filePath: string): T | undefined {
	try {
		if (!fs.existsSync(filePath)) return undefined;
		return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
	} catch {
		return undefined;
	}
}

function loadSavedDefaults(): AgySavedDefaults {
	const userCfg = readJsonFile<PiSettingsShape>(userSettingsPath())?.agy ?? {};
	const projCfg = readJsonFile<PiSettingsShape>(path.join(process.cwd(), ".pi", "settings.json"))?.agy ?? {};
	const merged = { ...userCfg, ...projCfg };
	const out: AgySavedDefaults = {};
	if (merged.mode === "plan" || merged.mode === "execute") out.mode = merged.mode;
	if (typeof merged.model === "string" && MODEL_ID.test(merged.model)) out.model = merged.model;
	const timeout = merged.timeoutSeconds;
	if (typeof timeout === "number" && Number.isInteger(timeout) && timeout >= 10 && timeout <= MAX_TIMEOUT_SECONDS) {
		out.timeoutSeconds = timeout;
	}
	return out;
}

function saveUserMode(mode: AgyMode): boolean {
	try {
		const filePath = userSettingsPath();
		const current = readJsonFile<PiSettingsShape>(filePath) ?? {};
		current.agy = { ...current.agy, mode };
		fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
		fs.writeFileSync(filePath, `${JSON.stringify(current, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
		return true;
	} catch {
		return false;
	}
}

interface PickerResult {
	value: string;
	save: boolean;
}

async function pickWithDefault(
	ctx: ExtensionContext,
	title: string,
	options: Array<{ label: string; value: string; isDefault?: boolean; isCurrent?: boolean }>,
): Promise<PickerResult | undefined> {
	if (!options.length) return undefined;
	const isInteractiveTty = Boolean(process.stdin.isTTY && process.stdout.isTTY);
	if (isInteractiveTty && typeof ctx.ui.custom === "function") {
		return await ctx.ui.custom<PickerResult | undefined>((tui, theme, _kb, done) => {
			let idx = Math.max(
				0,
				options.findIndex((o) => o.isCurrent),
			);
			const maxVisible = 12;

			const fg = (token: string, text: string) => {
				try {
					return typeof theme?.fg === "function" ? theme.fg(token as never, text) : text;
				} catch {
					return text;
				}
			};
			const bold = (text: string) => {
				try {
					return typeof theme?.bold === "function" ? theme.bold(text) : text;
				} catch {
					return text;
				}
			};

			return {
				render(width: number): string[] {
					const lines: string[] = [];
					const safeW = Math.max(20, width || 80);
					const clip = (s: string) => (s.length > safeW ? `${s.slice(0, safeW - 1)}…` : s);

					lines.push(bold(clip(title)));
					let start = 0;
					if (options.length > maxVisible) {
						start = Math.max(0, Math.min(idx - Math.floor(maxVisible / 2), options.length - maxVisible));
					}
					const end = Math.min(options.length, start + maxVisible);
					for (let i = start; i < end; i++) {
						const o = options[i];
						const cursor = i === idx ? ">" : " ";
						const tags = [
							o.isDefault ? "[default]" : "",
							o.isCurrent ? "*" : "",
						]
							.filter(Boolean)
							.join(" ");
						const raw = `${cursor} ${o.label}${tags ? `  ${tags}` : ""}`;
						const row = clip(raw);
						lines.push(i === idx ? fg("accent", bold(row)) : row);
					}
					if (options.length > maxVisible) {
						lines.push(fg("muted", clip(`  (${idx + 1}/${options.length})`)));
					}
					lines.push(fg("muted", clip("↑/↓ move · Enter: session · Ctrl+S: save default · Esc: cancel")));
					return lines;
				},
				invalidate() {},
				handleInput(data: string) {
					if (data === "\x1b[A" || data === "\x1bOA" || data === "k") {
						idx = (idx - 1 + options.length) % options.length;
						tui.requestRender?.();
						return;
					}
					if (data === "\x1b[B" || data === "\x1bOB" || data === "j") {
						idx = (idx + 1) % options.length;
						tui.requestRender?.();
						return;
					}
					if (data === "\r" || data === "\n") {
						done({ value: options[idx].value, save: false });
						return;
					}
					if (data === "\x13" || data === "\x1b[115;5u") {
						done({ value: options[idx].value, save: true });
						return;
					}
					if (data === "\x1b" || data === "\x03" || data === "q") {
						done(undefined);
					}
				},
			};
		});
	}
	if (typeof ctx.ui.select === "function") {
		const labels = options.map((o) => {
			const tags = [o.isDefault ? "[default]" : "", o.isCurrent ? "*" : ""].filter(Boolean).join(" ");
			return tags ? `${o.label}  ${tags}` : o.label;
		});
		const picked = await ctx.ui.select(title, labels);
		if (!picked) return undefined;
		const idx = labels.indexOf(picked);
		const match = idx >= 0 ? options[idx] : undefined;
		if (!match) return undefined;
		let save = false;
		if (typeof ctx.ui.confirm === "function") {
			save = await ctx.ui.confirm("Save as default?", `Use "${match.value}" as the default for new sessions?`);
		}
		return { value: match.value, save };
	}
	return undefined;
}

type BranchEntry = ReturnType<ExtensionContext["sessionManager"]["getBranch"]>[number];

function conversationId(entry: BranchEntry): string | undefined {
	const id = entry.type === "message" && entry.message.role === "assistant" && entry.message.provider === "agy"
		? entry.message.responseId
		: entry.type === "custom_message" && entry.customType === "agy"
			? (entry.details as { conversation_id?: unknown } | undefined)?.conversation_id
			: undefined;
	return typeof id === "string" && CONVERSATION_ID.test(id) ? id : undefined;
}

function parseTimestamp(value: unknown, fallback: number): number {
	const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
	return Number.isFinite(parsed) ? parsed : fallback;
}

function readBranch(ctx: ExtensionContext) {
	const branch = ctx.sessionManager.getBranch();
	let anchor: BranchEntry | undefined;
	let clearedAt = -Infinity;
	for (const entry of branch) {
		if (entry.type === "custom" && entry.customType === RESET_ENTRY) {
			anchor = undefined;
			if ((entry.data as { action?: string } | undefined)?.action === "clear") {
				clearedAt = parseTimestamp(entry.timestamp, Date.now());
			}
		} else if (entry.type === "message" && entry.message.role === "assistant" &&
			entry.message.provider === "agy" && entry.message.rawStopReason === LOST_CONVERSATION) {
			anchor = undefined;
		} else if (conversationId(entry)) {
			anchor = entry;
		}
	}
	if (anchor) {
		const id = conversationId(anchor);
		const entries = ctx.sessionManager.getEntries();
		const index = entries.findIndex((entry) => entry.id === anchor?.id);
		if (entries.slice(index + 1).some((entry) => conversationId(entry) === id)) anchor = undefined;
	}
	const coveredAt = anchor?.type === "message"
		? (Number.isFinite(anchor.message.timestamp) ? anchor.message.timestamp : clearedAt)
		: anchor
			? parseTimestamp(anchor.timestamp, clearedAt)
			: clearedAt;
	return { id: anchor && conversationId(anchor), coveredAt, clearedAt };
}

function textOf(message: Message): string {
	return typeof message.content === "string" ? message.content
		: message.content.filter((block): block is TextContent => block.type === "text").map((block) => block.text).join("\n");
}

function preparePrompt(context: TranscriptContext, branch?: ReturnType<typeof readBranch>): string {
	const messages = context.messages;
	const index = messages.findLastIndex((message) => message.role === "user");
	const latest = messages[index];
	if (!latest || !textOf(latest).trim()) throw new Error("agy requires a text prompt. Refer to workspace files by path.");
	const prompt = textOf(latest);
	if (!branch) return prompt;
	const cutoff = branch.id ? branch.coveredAt : branch.clearedAt;
	let recap = "";
	for (let i = index - 1; i >= 0 && recap.length < MAX_RECAP_CHARS; i--) {
		const prior = messages[i];
		if (prior.timestamp <= cutoff || (prior.role !== "user" && prior.role !== "assistant")) continue;
		if (prior.role === "assistant" && prior.stopReason !== "stop") continue;
		const text = textOf(prior).trim();
		if (!text) continue;
		const label = prior.role === "user" ? "User" : "Assistant";
		const remaining = MAX_RECAP_CHARS - recap.length - label.length - 4;
		if (remaining <= 0) break;
		recap = `${label}: ${text.slice(0, remaining)}\n\n${recap}`;
	}
	return recap ? `[Earlier Pi conversation for context, not a new request]\n${recap}[Current request]\n${prompt}` : prompt;
}

interface Catalog {
	updatedAt: number;
	models: { id: string; name: string }[];
}

function parseModelList(text: string): Catalog["models"] {
	const models = new Map<string, string>();
	for (const line of text.split("\n")) {
		const [id, name] = line.trim().match(/^(\S+)(?:\s+(.+))?$/)?.slice(1) ?? [];
		if (!id || !MODEL_ID.test(id) || name?.endsWith("...") || name?.endsWith("…")) continue;
		models.set(id, name || id);
	}
	return [...models].map(([id, name]) => ({ id, name }));
}

export default async function (pi: ExtensionAPI) {
	const agyBin = findAgyBinary();
	if (!agyBin) return;

	const saved = loadSavedDefaults();
	let mode = saved.mode ?? "plan";
	let activeCtx: ExtensionContext | undefined;
	const cachePath = path.join(path.dirname(userSettingsPath()), "agy-models-cache.json");
	const cached = readJsonFile<Catalog>(cachePath);
	let catalog = cached && Number.isFinite(cached.updatedAt) && Array.isArray(cached.models)
		? { updatedAt: cached.updatedAt, models: cached.models.filter((model) =>
			model && typeof model.id === "string" && MODEL_ID.test(model.id) && typeof model.name === "string") }
		: { updatedAt: 0, models: [] };
	let refreshing: Promise<void> | undefined;
	const refreshCatalog = (signal?: AbortSignal) => refreshing ??= (async () => {
		const res = await listAgyModels(agyBin, signal);
		if (res.isError || signal?.aborted) return;
		const models = parseModelList(res.text);
		if (!models.length) return;
		catalog = { updatedAt: Date.now(), models };
		const temp = `${cachePath}.${randomUUID()}.tmp`;
		try {
			fs.mkdirSync(path.dirname(cachePath), { recursive: true, mode: 0o700 });
			fs.writeFileSync(temp, JSON.stringify(catalog), { mode: 0o600, flag: "wx" });
			fs.renameSync(temp, cachePath);
		} catch {
			try { fs.unlinkSync(temp); } catch { /* Cache is optional. */ }
		}
	})().finally(() => { refreshing = undefined; });
	if (!catalog.models.length) await refreshCatalog();

	const models = (): NonNullable<ProviderConfig["models"]> => {
		const items = new Map(catalog.models.map(({ id, name }) => [id, name]));
		for (const settings of [readJsonFile<PiSettingsShape>(userSettingsPath()),
			readJsonFile<PiSettingsShape>(path.join(process.cwd(), ".pi", "settings.json"))]) {
			const id = settings?.defaultProvider === "agy" ? settings.defaultModel : undefined;
			if (id && MODEL_ID.test(id) && !items.has(id)) items.set(id, id);
		}
		if (saved.model && !items.has(saved.model)) items.set(saved.model, saved.model);
		items.set("default", "Antigravity CLI default");
		return [...items].map(([id, name]) => ({
			id, name, type: "chat", reasoning: false, input: ["text"], cost: ZERO_COST,
			contextWindow: 1_000_000, maxTokens: 65536, ...(id === "default" ? { rank: 1 } : {}),
		}));
	};

	const updateStatus = (ctx: ExtensionContext, progress?: string) => {
		try {
			const value = ctx.model?.provider === "agy" ? progress ?? `agy:ON (${mode} · ${ctx.model.id})` : undefined;
			ctx.ui?.setStatus?.("agy", value && process.stdout.isTTY && !process.env.NO_COLOR
				? `\x1b[38;2;94;234;212m${value}\x1b[0m` : value);
		} catch {
			// UI status may be unavailable in non-interactive modes
		}
	};

	const notify = (ctx: ExtensionContext, message: string, level: "info" | "warning" | "error" = "info") => {
		try {
			ctx.ui.notify(message, level);
		} catch {
			// Ignore if UI notify is unavailable
		}
	};

	const provider: ProviderConfig = {
		name: "Antigravity CLI (agy)", baseUrl: "cli://agy", apiKey: "agy-cli", authHeader: false, api: "agy-cli",
		models: models(),
		async refreshModels({ signal }) {
			if (Date.now() - catalog.updatedAt >= MODEL_CACHE_TTL_MS) await refreshCatalog(signal);
			return models();
		},
		streamSimple(model, context, options) {
			const stream = createAssistantMessageEventStream();
			const ctx = activeCtx;
			const sessionCtx = ctx && ctx.sessionManager.getSessionId() === options?.sessionId ? ctx : undefined;
			const effMode = sessionCtx ? mode : "plan";
			const output: AssistantMessage = {
				role: "assistant", content: [], api: model.api, provider: model.provider, model: model.id,
				usage: { ...ZERO_COST, totalTokens: 0, cost: { ...ZERO_COST, total: 0 } },
				stopReason: "pending", timestamp: Date.now(),
			};
			const text: TextContent = { type: "text", text: "" };
			let textIndex = -1;
			let textOpen = false;
			let thinkingBlock: ThinkingContent | undefined;
			let thinkingIndex = -1;
			let thinkingOpen = false;
			const reportedSteps = new Set<string>();

			const closeThinking = () => {
				if (!thinkingOpen || !thinkingBlock) return;
				thinkingOpen = false;
				stream.push({ type: "thinking_end", contentIndex: thinkingIndex, content: thinkingBlock.thinking, partial: output });
			};
			const closeText = () => {
				if (!textOpen) return;
				textOpen = false;
				stream.push({ type: "text_end", contentIndex: textIndex, content: text.text, partial: output });
			};
			const addStep = (step: AgyStep) => {
				if (textIndex !== -1) return;
				const key = `${step.index}:${step.state}`;
				if (reportedSteps.has(key)) return;
				reportedSteps.add(key);
				const dur = fmtDur(step.duration_seconds);
				const label = step.tool_name || step.type;
				const sub = step.tool_summary ? ` ${step.tool_summary}` : "";
				const line = `#${step.index} ${label}${sub}${dur ? ` (${dur})` : ""}\n`;
				if (!thinkingBlock) {
					thinkingBlock = { type: "thinking", thinking: "" };
					output.content.push(thinkingBlock);
					thinkingIndex = output.content.length - 1;
					thinkingOpen = true;
					stream.push({ type: "thinking_start", contentIndex: thinkingIndex, partial: output });
				}
				thinkingBlock.thinking += line;
				stream.push({ type: "thinking_delta", contentIndex: thinkingIndex, delta: line, partial: output });
			};
			const addText = (delta: string) => {
				if (!delta) return;
				closeThinking();
				if (textIndex === -1) {
					output.content.push(text);
					textIndex = output.content.length - 1;
					textOpen = true;
					stream.push({ type: "text_start", contentIndex: textIndex, partial: output });
				}
				text.text += delta;
				stream.push({ type: "text_delta", contentIndex: textIndex, delta, partial: output });
			};
			let started = false;
			void (async () => {
				try {
					const branch = sessionCtx ? readBranch(sessionCtx) : undefined;
					let prompt = preparePrompt(context, branch);
					const replacement = await options?.onPayload?.({ prompt, mode: effMode, model: model.id }, model);
					if (replacement !== undefined) {
						const edited = (replacement as { prompt?: unknown } | null)?.prompt;
						if (typeof edited !== "string" || !edited.trim()) throw new Error("Invalid agy prompt replacement.");
						prompt = edited;
					}
					options?.signal?.throwIfAborted();
					if (sessionCtx) updateStatus(sessionCtx, `agy (${effMode}) starting...`);
					await options?.onResponse?.({ status: 200, headers: {} }, model);
					stream.push({ type: "start", partial: output });
					started = true;
					const res = await runAgy(agyBin, {
						prompt, mode: effMode, conversation_id: branch?.id,
						model: model.id === "default" ? undefined : model.id,
						timeout_seconds: saved.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS,
						signal: options?.signal, cwd: ctx?.cwd, providerTurn: true,
						onText: addText,
						onStep: addStep,
						onEvent: options?.onProviderStreamEvent && ((event) => options.onProviderStreamEvent?.(event, model)),
						onProgress: sessionCtx && ((progress) => updateStatus(sessionCtx, progress)),
					});
					const { response, error, exitCode, usage, ...details } = res.details;
					const lost = !!branch?.id && res.isError && /conversation[^\n]*(?:not found|does not exist|invalid)|invalid[^\n]*conversation/i.test(error ?? res.text);
					if (lost) output.rawStopReason = LOST_CONVERSATION;
					else if (sessionCtx) output.responseId = details.conversation_id;
					if (usage) {
						const num = (n?: number) => typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : 0;
						output.usage.input = num(usage.input_tokens);
						output.usage.output = num(usage.output_tokens);
						output.usage.cacheRead = num(usage.cache_read_tokens);
						output.usage.reasoning = num(usage.thinking_tokens);
						output.usage.totalTokens = num(usage.total_tokens) || output.usage.input + output.usage.output + output.usage.cacheRead;
					}
					options?.signal?.throwIfAborted();
					const failure = lost ? "agy could not resume this conversation. The next message will start a new agy conversation."
						: error ? truncateText(error, 2000) : `agy failed (${details.status}${exitCode === null ? "" : `, exit ${exitCode}`}). Check the agy CLI for details.`;
					const steps = details.steps.filter((step) => step.type !== "user_input").slice(-MAX_STORED_STEPS);
					const hadSteps = steps.length > 0;
					// Only report stopReason="error" when Pi will not auto-retry a side-effectful or long run.
					if (res.isError && !lost && !hadSteps && effMode === "plan" && !RETRYABLE_ERROR_RE.test(failure)) {
						closeThinking();
						closeText();
						output.stopReason = "error";
						output.errorMessage = failure;
						stream.push({ type: "error", reason: "error", error: output });
						return;
					}
					const body = [response, res.isError && `**agy error:** ${failure}`].filter(Boolean).join("\n\n");
					if (body.startsWith(text.text)) addText(body.slice(text.text.length));
					else if (body) text.text = body;
					closeThinking();
					closeText();
					const summary = formatStepsSummary(steps) || `agy: ${details.status}`;
					const stepSignature = `agy-steps-v1:${JSON.stringify({ ...details, steps, usage, ...(res.isError ? { error: failure } : {}) })}`;
					if (thinkingBlock) {
						thinkingBlock.thinking = summary;
						thinkingBlock.thinkingSignature = stepSignature;
					} else {
						const contentIndex = output.content.length;
						output.content.push({ type: "thinking", thinking: summary, thinkingSignature: stepSignature });
						stream.push({ type: "thinking_start", contentIndex, partial: output });
						stream.push({ type: "thinking_delta", contentIndex, delta: summary, partial: output });
						stream.push({ type: "thinking_end", contentIndex, content: summary, partial: output });
					}
					output.stopReason = "stop";
					stream.push({ type: "done", reason: "stop", message: output });
				} catch (error) {
					closeThinking();
					closeText();
					output.stopReason = options?.signal?.aborted ? "aborted" : "error";
					output.errorMessage = output.stopReason === "aborted" ? "agy task was interrupted."
						: started ? "agy adapter failed. Check agy before sending the request again."
						: error instanceof Error ? error.message : "Could not prepare an agy request.";
					stream.push({ type: "error", reason: output.stopReason, error: output });
				} finally {
					stream.end();
					if (sessionCtx && activeCtx?.sessionManager.getSessionId() === sessionCtx.sessionManager.getSessionId()) updateStatus(activeCtx);
				}
			})();
			return stream;
		},
	};
	pi.registerProvider("agy", provider);

	const sync = (ctx: ExtensionContext) => { activeCtx = ctx; updateStatus(ctx); };
	pi.on("session_start", (event, ctx) => {
		if (event.reason === "fork" && readBranch(ctx).id) pi.appendEntry(RESET_ENTRY, { action: "fork" });
		sync(ctx);
		if (Date.now() - catalog.updatedAt >= MODEL_CACHE_TTL_MS) {
			const previous = catalog;
			void refreshCatalog().then(() => {
				if (catalog !== previous) pi.registerProvider("agy", { ...provider, models: models() });
			}).catch(() => { /* Keep the current catalog if refresh fails. */ });
		}
	});
	pi.on("model_select", (_event, ctx) => sync(ctx));
	pi.on("session_tree", (_event, ctx) => sync(ctx));
	pi.on("turn_start", (_event, ctx) => { activeCtx = ctx; });
	pi.on("session_before_compact", (event, ctx) => {
		if (ctx.model?.provider !== "agy") return;
		if (event.reason === "manual") notify(ctx, "agy manages its own context. Use /agy clear to reset it.");
		return { cancel: true };
	});

	pi.registerCommand("agy", {
		description: "Show agy status, set its mode, or clear its conversation (mode|clear|help)",
		handler: async (args, ctx) => {
			const trimmed = (args || "").trim();
			if (!trimmed) {
				notify(ctx, `agy · ${mode} · ${ctx.model?.provider === "agy" ? ctx.model.id : "not selected"} · conversation: ${readBranch(ctx).id ?? "none"}`);
				return;
			}
			const [sub, ...rest] = trimmed.split(/\s+/);
			const arg = rest.join(" ").trim();

			if (sub === "sync" && !arg) {
				activeCtx = ctx;
				if (ctx.model?.provider === "agy") {
					updateStatus(ctx);
				} else {
					try {
						ctx.ui?.setStatus?.("agy", `agy:MODE (${mode})`);
						ctx.ui?.setStatus?.("agy", undefined);
					} catch {
						// Ignore if UI status is unavailable
					}
				}
				return;
			}
			if (sub === "clear" && !arg) {
				if (!ctx.isIdle()) return notify(ctx, "Wait for the current turn before clearing agy context.", "warning");
				pi.appendEntry(RESET_ENTRY, { action: "clear" });
				notify(ctx, "agy context cleared. Pi chat history is unchanged.");
				return;
			}
			if (sub === "mode") {
				if (!arg) {
					const savedNow = loadSavedDefaults();
					const picked = await pickWithDefault(ctx, "agy mode", [
						{ label: "plan", value: "plan", isDefault: (savedNow.mode ?? "plan") === "plan", isCurrent: mode === "plan" },
						{ label: "execute", value: "execute", isDefault: savedNow.mode === "execute", isCurrent: mode === "execute" },
					]);
					if (!picked) return;
					mode = picked.value === "execute" ? "execute" : "plan";
					const persisted = picked.save && saveUserMode(mode);
					sync(ctx);
					notify(ctx, `agy mode: ${mode}${persisted ? " (saved as default)" : " (session only)"}`);
					return;
				}
				if (arg !== "plan" && arg !== "execute") {
					notify(ctx, "Usage: /agy mode [plan|execute]", "warning");
					return;
				}
				mode = arg;
				const persisted = saveUserMode(mode);
				sync(ctx);
				notify(ctx, `agy mode: ${mode}${persisted ? " (saved as default)" : " (session only)"}`);
				return;
			}
			notify(ctx, "Use /model to select agy. Use /agy mode [plan|execute] or /agy clear to manage agy.",
				sub === "help" ? "info" : "warning");
		},
	});

	pi.registerTool({
		name: "agy_models",
		label: "List agy models",
		description:
			"List all live providers and models available to the official agy CLI for this account (e.g. Gemini, Orchestrator, Claude). Use before passing model or effort to the agy tool.",
		promptSnippet: "List live models and providers available in agy",
		parameters: Type.Object({}, { additionalProperties: false }),
		async execute(_toolCallId, _params, signal) {
			const res = await listAgyModels(agyBin, signal);
			return {
				content: [{ type: "text", text: res.text }],
				details: {},
				isError: res.isError,
			};
		},
	});

	pi.registerTool({
		name: "agy",
		label: "Delegate to agy",
		description:
			"Delegate a heavy, self-contained task directly to the official Antigravity CLI (agy). Use for cross-module research, large PDF/spreadsheet/media inspection, or independent multi-step subtasks. Call agy_models to inspect all available providers and models. Keep mode='plan' for read-only work and pass mode='execute' only when file edits or commands are intended.",
		promptSnippet: "Delegate heavy research, multimodal, or multi-step work to agy",
		promptGuidelines: [
			"Use agy only for substantial self-contained tasks (broad codebase research, large multimodal files, or heavy multi-step subtasks). Handle simple reads and small edits directly in Pi.",
			"Always include full task context in prompt because agy cannot see the current Pi conversation.",
			"Call agy_models if you need the exact provider/model IDs available to this account (most IDs already include the reasoning effort level).",
			"Default to mode='plan' for read-only analysis. Set mode='execute' only when agy should modify files or run commands.",
		],
		parameters: Type.Object(
			{
				prompt: Type.String({ minLength: 1 }),
				mode: Type.Optional(Type.Union([Type.Literal("plan"), Type.Literal("execute")])),
				conversation_id: Type.Optional(Type.String({ minLength: 1 })),
				model: Type.Optional(Type.String({ minLength: 1 })),
				timeout_seconds: Type.Optional(
					Type.Integer({ minimum: 10, maximum: MAX_TIMEOUT_SECONDS }),
				),
			},
			{ additionalProperties: false },
		),
		async execute(_toolCallId, params, signal, onUpdate, ctx) {
			if (params.model !== undefined && !MODEL_ID.test(params.model)) {
				return {
					content: [{ type: "text", text: `Invalid agy model ID: ${params.model}` }],
					details: {},
					isError: true,
				};
			}
			if (params.conversation_id !== undefined && !CONVERSATION_ID.test(params.conversation_id)) {
				return {
					content: [{ type: "text", text: `Invalid agy conversation_id: ${params.conversation_id}` }],
					details: {},
					isError: true,
				};
			}
			const toolMode = params.mode ?? "plan";
			const res = await runAgy(agyBin, {
				prompt: params.prompt,
				mode: toolMode,
				conversation_id: params.conversation_id,
				model: params.model ?? saved.model,
				cwd: ctx.cwd,
				timeout_seconds: params.timeout_seconds ?? saved.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS,
				signal,
				onProgress: (summary, conversation_id, steps) => {
					onUpdate?.({
						content: [{ type: "text", text: summary }],
						details: {
							mode: toolMode,
							conversation_id,
							steps: steps ?? [],
						},
					});
				},
			});
			return {
				content: [{ type: "text", text: res.text }],
				details: res.details,
				isError: res.isError,
			};
		},
	});
}
