/**
 * ---
 * name: agy-cli
 * description: Official Antigravity CLI subprocess runner, stream-json parser, and formatting helpers.
 * version: "1.1.0"
 * updated: "2026.12.30"
 * ---
 */

import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";

export const DEFAULT_TIMEOUT_SECONDS = 300;
export const MAX_TIMEOUT_SECONDS = 1800;
export const MAX_RESPONSE_CHARS = 24000;
export const MAX_STDERR_CHARS = 2000;
export const MAX_STEP_SUMMARY = 20;
export const UPDATE_THROTTLE_MS = 800;
export const MODELS_TIMEOUT_MS = 15000;
export const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;
export const CONVERSATION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export const ZERO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
export const RETRYABLE_ERROR_RE =
	/overloaded|server_busy|currently busy|high demand|at capacity|admission ceiling|rate.?limit|too many requests|throttling|(?<![a-z0-9])(?:429|500|502|503|504|520|524|525)(?![a-z0-9])|unavailable|server.?error|internal.?error|api_error|upstream|stream|network.?error|connection|other side closed|fetch failed|getaddrinfo|ECONN|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|socket|timed? out|timeout|terminated|ended without|empty response|disconnected|cut short|before it was complete|canceled|retry|ResourceExhausted|usage_unavailable|user_unavailable/i;

export type AgyMode = "plan" | "execute";

export interface AgyUsage {
	input_tokens?: number;
	output_tokens?: number;
	thinking_tokens?: number;
	cache_read_tokens?: number;
	total_tokens?: number;
}

export interface AgyStep {
	index: number;
	type: string;
	state: string;
	duration_seconds?: number;
	tool_name?: string;
	tool_summary?: string;
	tokens?: number;
}

export interface AgyResult {
	status?: string;
	response?: string;
	conversation_id?: string;
	duration_seconds?: number;
	num_turns?: number;
	usage?: AgyUsage;
	error?: string;
}

export interface AgyRunOutcome {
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

export interface ModelCatalogEntry {
	id: string;
	name: string;
}

const PREFERRED_TOOL_KEYS = [
	"toolSummary", "CommandLine", "Path", "AbsolutePath", "TargetFile",
	"Query", "Url", "SearchPath", "DirectoryPath", "Prompt", "Description",
];

function subprocessEnv(): NodeJS.ProcessEnv {
	return { ...process.env, PI_AGY_SUBPROCESS: "1" };
}

export function nonNeg(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

export function findAgyBinary(): string | undefined {
	if (process.env.PI_AGY_SUBPROCESS === "1" || process.env.HIHI_AGY_SUBPROCESS === "1") return undefined;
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

export function truncateText(text: string, limit: number): string {
	if (text.length <= limit) return text;
	return `${text.slice(0, limit)}\n\n[truncated ${text.length - limit} chars]`;
}

export function fmtDur(seconds?: number): string {
	if (typeof seconds !== "number" || !Number.isFinite(seconds)) return "";
	return seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`;
}

export function safeLabel(value: unknown): string {
	return typeof value === "string" ? value.replace(/[^A-Za-z0-9_. :/-]/g, "").slice(0, 100).trim() : "";
}

export function extractToolSummary(toolInfo: Record<string, unknown> | undefined): string | undefined {
	const params = toolInfo?.parameters;
	if (!params || typeof params !== "object" || Array.isArray(params)) return undefined;
	const p = params as Record<string, unknown>;
	const pick = (v: unknown) => (typeof v === "string" && v.trim() ? v : "");
	const raw = PREFERRED_TOOL_KEYS.map((k) => pick(p[k])).find(Boolean) || Object.values(p).map(pick).find(Boolean);
	if (!raw) return undefined;
	const oneLine = raw.replace(/\s+/g, " ").trim();
	return oneLine.length > 120 ? `${oneLine.slice(0, 117)}...` : oneLine;
}

export function formatStepsSummary(steps: AgyStep[]): string {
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

export function formatResult(res: AgyResult, fallbackText: string, steps: AgyStep[]): string {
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

export function parseModelList(text: string): ModelCatalogEntry[] {
	const models = new Map<string, string>();
	for (const line of text.split("\n")) {
		const [id, name] = line.trim().match(/^(\S+)(?:\s+(.+))?$/)?.slice(1) ?? [];
		if (!id || !MODEL_ID.test(id) || name?.endsWith("...") || name?.endsWith("…")) continue;
		models.set(id, name || id);
	}
	return [...models].map(([id, name]) => ({ id, name }));
}

export function applyResultFields(target: AgyResult, src: Record<string, unknown>): boolean {
	if (typeof src.conversation_id === "string" && CONVERSATION_ID.test(src.conversation_id)) {
		target.conversation_id = src.conversation_id;
	}
	const hasResponse = typeof src.response === "string";
	if (hasResponse) target.response = src.response as string;
	if (typeof src.status === "string") target.status = src.status;
	if (typeof src.error === "string") target.error = src.error;
	if (typeof src.duration_seconds === "number") target.duration_seconds = src.duration_seconds;
	if (typeof src.num_turns === "number") target.num_turns = src.num_turns;
	if (src.usage && typeof src.usage === "object") target.usage = src.usage as AgyUsage;
	return hasResponse;
}

export function listAgyModels(agyBin: string, signal?: AbortSignal): Promise<{ text: string; isError: boolean }> {
	return new Promise((resolve) => {
		execFile(
			agyBin,
			["models"],
			{
				timeout: MODELS_TIMEOUT_MS,
				maxBuffer: 512 * 1024,
				killSignal: "SIGKILL",
				signal,
				encoding: "utf8",
				env: subprocessEnv(),
			},
			(err, stdout, stderr) => {
				const clean = (stdout || "")
					.split("\n")
					.map((line) => {
						const idx = line.lastIndexOf("\r");
						return (idx === -1 ? line : line.slice(idx + 1)).trim();
					})
					.filter(Boolean)
					.join("\n");
				if (err) {
					const errTail = (stderr || "").slice(-MAX_STDERR_CHARS).trim();
					const msg = [clean, errTail].filter(Boolean).join("\n") || `Failed to list agy models: ${err.message}`;
					resolve({ text: msg, isError: true });
					return;
				}
				resolve({ text: clean || "No models returned by agy models.", isError: false });
			},
		);
	});
}

export function runAgy(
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
			env: subprocessEnv(),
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
				sawResult = true;
				applyResultFields(finalResult, evt.result as Record<string, unknown>);
				await opts.onEvent?.({ event: "result", status: finalResult.status });
				return;
			}
			if (applyResultFields(finalResult, evt)) sawResult = true;
		};

		// Strict LF-only JSONL framing so U+2028/U+2029 inside JSON strings never split a record.
		let parserFailed = false;
		const parsing = (async () => {
			const decoder = new StringDecoder("utf8");
			let pending = "";
			for await (const chunk of child.stdout) {
				if (opts.signal?.aborted) break;
				pending += decoder.write(chunk);
				let nl: number;
				while ((nl = pending.indexOf("\n")) !== -1) {
					const line = pending.slice(0, nl).replace(/\r$/, "");
					pending = pending.slice(nl + 1);
					if (opts.signal?.aborted) break;
					await handleLine(line);
				}
			}
			pending += decoder.end();
			if (!opts.signal?.aborted && pending.trim()) {
				await handleLine(pending.replace(/\r$/, ""));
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
