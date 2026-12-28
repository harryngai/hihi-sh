/**
 * ---
 * name: agy
 * description: Delegate tasks or route sticky /agy sessions directly to the official agy CLI via stream-json with step tracking and token usage logging.
 * version: "1.8.3"
 * updated: "2026.12.28"
 * ---
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const DEFAULT_TIMEOUT_SECONDS = 300;
const MAX_TIMEOUT_SECONDS = 1800;
const MAX_RESPONSE_CHARS = 24000;
const MAX_STDERR_CHARS = 2000;
const MAX_STEP_SUMMARY = 20;
const UPDATE_THROTTLE_MS = 800;
const MODELS_TIMEOUT_MS = 15000;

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

interface AgySessionState {
	sticky: boolean;
	mode: AgyMode;
	model?: string;
	conversation_id?: string;
	busy: boolean;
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
					child.kill("SIGTERM");
				} catch {
					// Already exited
				}
			}
		}, MODELS_TIMEOUT_MS);
		timer.unref?.();

		const onAbort = () => {
			try {
				child.kill("SIGTERM");
			} catch {
				// Already exited
			}
		};
		if (signal?.aborted) onAbort();
		else signal?.addEventListener("abort", onAbort, { once: true });

		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (c: string) => {
			stdout += c;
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
		onProgress?: (summary: string, conversationId?: string, steps?: AgyStep[]) => void;
	},
): Promise<AgyRunOutcome> {
	const args = ["-p", opts.prompt, "--output-format", "stream-json"];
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
			env: { ...process.env, HIHI_AGY_SUBPROCESS: "1" },
		});

		let stdoutBuf = "";
		let stderrTail = "";
		let streamedText = "";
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

		const onAbort = () => stopChild();
		if (opts.signal?.aborted) {
			stopChild();
		} else {
			opts.signal?.addEventListener("abort", onAbort, { once: true });
		}

		const handleLine = (line: string) => {
			const trimmed = line.trim();
			if (!trimmed) return;
			let evt: Record<string, unknown>;
			try {
				evt = JSON.parse(trimmed) as Record<string, unknown>;
			} catch {
				return;
			}
			if (typeof evt.conversation_id === "string" && evt.conversation_id) {
				finalResult.conversation_id = evt.conversation_id;
			}
			if (evt.event === "step_update" && evt.step_update && typeof evt.step_update === "object") {
				const su = evt.step_update as Record<string, unknown>;
				if (typeof su.conversation_id === "string" && su.conversation_id) {
					finalResult.conversation_id = su.conversation_id;
				}
				const idx = typeof su.step_index === "number" ? su.step_index : undefined;
				const stepType = typeof su.step_type === "string" ? su.step_type : "step";
				const stepState = typeof su.state === "string" ? su.state : "";
				const stepDur = typeof su.duration_seconds === "number" ? su.duration_seconds : undefined;
				const toolInfo =
					su.tool_info && typeof su.tool_info === "object" && !Array.isArray(su.tool_info)
						? (su.tool_info as Record<string, unknown>)
						: undefined;
				const toolName =
					typeof su.tool_name === "string" && su.tool_name.trim()
						? su.tool_name.trim()
						: typeof toolInfo?.name === "string" && toolInfo.name.trim()
							? toolInfo.name.trim()
							: undefined;
				const toolSummary = extractToolSummary(toolInfo);
				const stepUsage =
					su.usage && typeof su.usage === "object" && !Array.isArray(su.usage)
						? (su.usage as Record<string, unknown>)
						: undefined;
				const stepTokens = typeof stepUsage?.total_tokens === "number" ? stepUsage.total_tokens : undefined;
				if (idx !== undefined) {
					const prev = stepMap.get(idx);
					stepMap.set(idx, {
						index: idx,
						type: stepType || prev?.type || "step",
						state: stepState || prev?.state || "",
						duration_seconds: stepDur ?? prev?.duration_seconds,
						tool_name: toolName ?? prev?.tool_name,
						tool_summary: toolSummary ?? prev?.tool_summary,
						tokens: stepTokens ?? prev?.tokens,
					});
				}
				if (typeof su.text_delta === "string") {
					streamedText += su.text_delta;
					emitProgress(`agy (${opts.mode}) step #${idx ?? "?"} writing...`);
				} else if (stepType !== "user_input") {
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
				if (typeof r.conversation_id === "string" && r.conversation_id) {
					finalResult.conversation_id = r.conversation_id;
				}
				if (typeof r.response === "string") finalResult.response = r.response;
				if (typeof r.status === "string") finalResult.status = r.status;
				if (typeof r.error === "string") finalResult.error = r.error;
				if (typeof r.duration_seconds === "number") finalResult.duration_seconds = r.duration_seconds;
				if (typeof r.num_turns === "number") finalResult.num_turns = r.num_turns;
				if (r.usage && typeof r.usage === "object") finalResult.usage = r.usage as AgyUsage;
				return;
			}
			if (typeof evt.text_delta === "string") {
				streamedText += evt.text_delta;
				emitProgress(`agy (${opts.mode}) working...`);
			}
			if (typeof evt.response === "string") finalResult.response = evt.response;
			if (typeof evt.status === "string") finalResult.status = evt.status;
			if (typeof evt.error === "string") finalResult.error = evt.error;
			if (typeof evt.duration_seconds === "number") finalResult.duration_seconds = evt.duration_seconds;
			if (typeof evt.num_turns === "number") finalResult.num_turns = evt.num_turns;
			if (evt.usage && typeof evt.usage === "object") finalResult.usage = evt.usage as AgyUsage;
		};

		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (chunk: string) => {
			stdoutBuf += chunk;
			let idx = stdoutBuf.indexOf("\n");
			while (idx !== -1) {
				handleLine(stdoutBuf.slice(0, idx));
				stdoutBuf = stdoutBuf.slice(idx + 1);
				idx = stdoutBuf.indexOf("\n");
			}
		});

		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (chunk: string) => {
			stderrTail = (stderrTail + chunk).slice(-MAX_STDERR_CHARS);
		});

		const finish = (code: number | null, err?: Error) => {
			if (settled) return;
			settled = true;
			if (killTimer) clearTimeout(killTimer);
			opts.signal?.removeEventListener("abort", onAbort);
			if (stdoutBuf.trim()) handleLine(stdoutBuf);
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
			if (err) {
				resolve({
					text: `Failed to run agy: ${err.message}`,
					isError: true,
					details: { mode: opts.mode, exitCode: null, status: "ERROR", steps },
				});
				return;
			}

			const ok = code === 0 && (!finalResult.status || finalResult.status === "SUCCESS");
			if (finalResult.usage) {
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
					status: finalResult.status ?? (ok ? "SUCCESS" : "ERROR"),
					conversation_id: finalResult.conversation_id,
					duration_seconds: finalResult.duration_seconds,
					num_turns: finalResult.num_turns,
					usage: finalResult.usage,
					steps,
					...(cleanBody ? { response: truncateText(cleanBody, MAX_RESPONSE_CHARS) } : {}),
					...(finalResult.error ? { error: finalResult.error } : {}),
				},
			});
		};

		child.on("error", (err) => finish(null, err));
		child.on("close", (code) => finish(code));
	});
}

interface AgySavedDefaults {
	mode?: AgyMode;
	model?: string;
}

interface PiSettingsShape {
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
	if (typeof merged.model === "string" && merged.model.trim()) out.model = merged.model.trim();
	return out;
}

function saveUserDefaults(state: AgySessionState): boolean {
	try {
		const filePath = userSettingsPath();
		const current = readJsonFile<PiSettingsShape>(filePath) ?? {};
		const nextAgy: AgySavedDefaults = { mode: state.mode };
		if (state.model) nextAgy.model = state.model;
		current.agy = nextAgy;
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

function formatState(state: AgySessionState): string {
	return [
		`agy sticky: ${state.sticky ? "on" : "off"}`,
		`mode: ${state.mode}`,
		`model: ${state.model ?? "default"}`,
		`conversation_id: ${state.conversation_id ?? "none"}`,
	].join("\n");
}

function helpText(): string {
	return [
		"/agy                       Show current status",
		"/agy on                    Route plain messages directly to agy (0 Pi tokens)",
		"/agy off                   Return to normal Pi chat",
		"/agy <prompt>              Send one prompt directly to agy (0 Pi tokens)",
		"/agy mode [plan|execute]   Pick (Enter=session, Ctrl+S=default) or set",
		"/agy model [id|default]    Pick (Enter=session, Ctrl+S=default) or set",
		"/agy models                List live available models from agy",
		"/agy clear                 Clear and reset agy context (keeps this chat)",
		"/agy help                  Show this help",
	].join("\n");
}

let persistedSticky = false;

export default function (pi: ExtensionAPI) {
	const agyBin = findAgyBinary();
	if (!agyBin) return;

	const saved = loadSavedDefaults();
	const state: AgySessionState = {
		sticky: persistedSticky,
		mode: saved.mode ?? "plan",
		model: saved.model,
		busy: false,
	};

	const styleStatus = (s: string) =>
		process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[38;2;94;234;212m${s}\x1b[0m` : s;

	const updateStatus = (ctx: ExtensionContext, text?: string) => {
		try {
			if (text) ctx.ui.setStatus("agy", styleStatus(text));
			else if (state.sticky) ctx.ui.setStatus("agy", styleStatus(`agy:ON (${state.mode}${state.model ? ` · ${state.model}` : ""})`));
			else ctx.ui.setStatus("agy", undefined);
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

	const sendDirect = (content: string, details: Record<string, unknown> = {}) => {
		pi.sendMessage(
			{
				customType: "agy",
				content,
				display: true,
				details,
			},
			{ triggerTurn: false },
		);
	};

	const runDirectPrompt = async (prompt: string, ctx: ExtensionContext) => {
		if (state.busy) {
			notify(ctx, "agy is already running a request.", "warning");
			return;
		}
		state.busy = true;
		updateStatus(ctx, `agy (${state.mode}) starting...`);
		try {
			const res = await runAgy(agyBin, {
				prompt,
				mode: state.mode,
				conversation_id: state.conversation_id,
				model: state.model,
				timeout_seconds: DEFAULT_TIMEOUT_SECONDS,
				onProgress: (summary) => updateStatus(ctx, summary),
			});
			if (res.details.conversation_id) {
				state.conversation_id = res.details.conversation_id;
			}
			sendDirect(res.text, res.details);
		} finally {
			state.busy = false;
			updateStatus(ctx);
		}
	};

	pi.on("session_start", (event, ctx) => {
		if (event.reason === "new" || event.reason === "resume" || event.reason === "fork") {
			state.conversation_id = undefined;
		}
		updateStatus(ctx);
	});

	pi.registerCommand("agy", {
		description: "Direct agy mode (on|off|mode|model|models|clear|help|<prompt>)",
		handler: async (args, ctx) => {
			const trimmed = (args || "").trim();
			if (!trimmed) {
				sendDirect(formatState(state));
				return;
			}
			const [sub, ...rest] = trimmed.split(/\s+/);
			const arg = rest.join(" ").trim();

			if (sub === "help") {
				sendDirect(helpText());
				return;
			}
			if (sub === "on") {
				state.sticky = true;
				persistedSticky = true;
				updateStatus(ctx);
				notify(ctx, `agy sticky mode ON (${state.mode}) · send /agy off to return to Pi`, "info");
				return;
			}
			if (sub === "off") {
				state.sticky = false;
				persistedSticky = false;
				updateStatus(ctx);
				notify(ctx, "agy sticky mode OFF · back to Pi", "info");
				return;
			}
			if (sub === "clear" || sub === "new") {
				state.conversation_id = undefined;
				notify(ctx, "agy context cleared", "info");
				return;
			}
			if (sub === "mode") {
				if (!arg) {
					const savedNow = loadSavedDefaults();
					const picked = await pickWithDefault(ctx, "agy mode", [
						{ label: "plan", value: "plan", isDefault: (savedNow.mode ?? "plan") === "plan", isCurrent: state.mode === "plan" },
						{ label: "execute", value: "execute", isDefault: savedNow.mode === "execute", isCurrent: state.mode === "execute" },
					]);
					if (!picked) return;
					state.mode = picked.value === "execute" ? "execute" : "plan";
					if (picked.save) saveUserDefaults(state);
					updateStatus(ctx);
					notify(ctx, `agy mode: ${state.mode}${picked.save ? " (saved as default)" : " (session only)"}`, "info");
					return;
				}
				if (arg !== "plan" && arg !== "execute") {
					notify(ctx, "Usage: /agy mode [plan|execute]", "warning");
					return;
				}
				state.mode = arg;
				saveUserDefaults(state);
				updateStatus(ctx);
				notify(ctx, `agy mode saved: ${state.mode}`, "info");
				return;
			}
			if (sub === "model") {
				if (!arg) {
					const res = await listAgyModels(agyBin);
					if (res.isError) {
						sendDirect(res.text, { isError: true });
						return;
					}
					const savedNow = loadSavedDefaults();
					const options: Array<{ label: string; value: string; isDefault?: boolean; isCurrent?: boolean }> = [
						{
							label: "default",
							value: "default",
							isDefault: !savedNow.model,
							isCurrent: !state.model,
						},
					];
					for (const line of res.text.split("\n")) {
						const label = line.trim();
						const id = label.split(/\s+/)[0];
						if (!id) continue;
						options.push({
							label,
							value: id,
							isDefault: savedNow.model === id,
							isCurrent: state.model === id,
						});
					}
					const picked = await pickWithDefault(ctx, `agy model (current: ${state.model ?? "default"})`, options);
					if (!picked) return;
					state.model = picked.value === "default" ? undefined : picked.value;
					if (picked.save) saveUserDefaults(state);
					updateStatus(ctx);
					notify(
						ctx,
						`agy model: ${state.model ?? "default"}${picked.save ? " (saved as default)" : " (session only)"}`,
						"info",
					);
					return;
				}
				state.model = arg === "default" ? undefined : arg;
				saveUserDefaults(state);
				updateStatus(ctx);
				notify(ctx, `agy model saved: ${state.model ?? "default"}`, "info");
				return;
			}
			if (sub === "models") {
				const res = await listAgyModels(agyBin);
				sendDirect(res.text, { isError: res.isError });
				return;
			}

			await runDirectPrompt(trimmed, ctx);
		},
	});

	pi.on("input", async (event, ctx) => {
		if (!state.sticky) return { action: "continue" };
		if (event.source === "extension") return { action: "continue" };
		const trimmed = event.text.trim();
		if (!trimmed || trimmed.startsWith("/")) return { action: "continue" };
		sendDirect(`> ${trimmed}`, { role: "prompt" });
		void runDirectPrompt(trimmed, ctx);
		return { action: "handled" };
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
		async execute(_toolCallId, params, signal, onUpdate) {
			const res = await runAgy(agyBin, {
				prompt: params.prompt,
				mode: params.mode ?? state.mode,
				conversation_id: params.conversation_id,
				model: params.model ?? state.model,
				timeout_seconds: params.timeout_seconds ?? DEFAULT_TIMEOUT_SECONDS,
				signal,
				onProgress: (summary, conversation_id, steps) => {
					onUpdate?.({
						content: [{ type: "text", text: summary }],
						details: {
							mode: params.mode ?? state.mode,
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
