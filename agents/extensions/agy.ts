/**
 * ---
 * name: agy
 * description: Delegate heavy research, multimodal, or multi-step tasks from Pi to the optional agy CLI via stream-json.
 * version: "1.2.0"
 * updated: "2026.12.28"
 * ---
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const DEFAULT_TIMEOUT_SECONDS = 300;
const MAX_TIMEOUT_SECONDS = 1800;
const MAX_RESPONSE_CHARS = 24000;
const MAX_STDERR_CHARS = 2000;
const UPDATE_THROTTLE_MS = 1000;

const AGY_EFFORTS = ["none", "low", "medium", "high", "xhigh", "max"] as const;
const MODELS_TIMEOUT_MS = 15000;

interface AgyUsage {
	input_tokens?: number;
	output_tokens?: number;
	thinking_tokens?: number;
	cache_read_tokens?: number;
	total_tokens?: number;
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

	const provider = modelName.startsWith("claude-")
		? "anthropic"
		: modelName.startsWith("gemini-")
			? "google"
			: "agy";
	const project = process.env.HIHI_PROJECT?.trim() || path.basename(process.cwd()) || "unknown";
	const line = `${JSON.stringify({
		ts: new Date().toISOString(),
		project,
		source: "agy",
		provider,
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

function formatResult(res: AgyResult, fallbackText: string): string {
	const lines: string[] = [];
	if (res.status) lines.push(`status: ${res.status}`);
	if (res.conversation_id) lines.push(`conversation_id: ${res.conversation_id}`);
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

export default function (pi: ExtensionAPI) {
	const agyBin = findAgyBinary();
	if (!agyBin) return;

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
			"Call agy_models if you need the exact provider/model IDs available to this account, and pass optional model and effort (none|low|medium|high|xhigh|max) directly to agy.",
			"Default to mode='plan' for read-only analysis. Set mode='execute' only when agy should modify files or run commands.",
		],
		parameters: Type.Object(
			{
				prompt: Type.String({ minLength: 1 }),
				mode: Type.Optional(Type.Union([Type.Literal("plan"), Type.Literal("execute")])),
				conversation_id: Type.Optional(Type.String({ minLength: 1 })),
				model: Type.Optional(Type.String({ minLength: 1 })),
				effort: Type.Optional(Type.Union(AGY_EFFORTS.map((e) => Type.Literal(e)))),
				timeout_seconds: Type.Optional(
					Type.Integer({ minimum: 10, maximum: MAX_TIMEOUT_SECONDS }),
				),
			},
			{ additionalProperties: false },
		),
		async execute(_toolCallId, params, signal, onUpdate) {
			const mode = params.mode ?? "plan";
			const timeoutSeconds = params.timeout_seconds ?? DEFAULT_TIMEOUT_SECONDS;
			const args = ["-p", params.prompt, "--output-format", "stream-json"];

			if (mode === "plan") {
				args.push("--mode", "plan");
			} else {
				args.push("--dangerously-skip-permissions");
			}
			if (params.conversation_id) {
				args.push("--conversation", params.conversation_id);
			}
			if (params.model) {
				args.push("--model", params.model);
			}
			if (params.effort) {
				args.push("--effort", params.effort);
			}
			args.push("--print-timeout", `${timeoutSeconds}s`);

			return await new Promise((resolve) => {
				const child = spawn(agyBin, args, {
					stdio: ["ignore", "pipe", "pipe"],
					env: { ...process.env, HIHI_AGY_SUBPROCESS: "1" },
				});

				let stdoutBuf = "";
				let stderrTail = "";
				let streamedText = "";
				let lastUpdateAt = 0;
				let finalResult: AgyResult = {};
				let settled = false;
				let killTimer: ReturnType<typeof setTimeout> | undefined;

				const emitUpdate = (summary: string, force = false) => {
					if (!onUpdate) return;
					const now = Date.now();
					if (!force && now - lastUpdateAt < UPDATE_THROTTLE_MS) return;
					lastUpdateAt = now;
					onUpdate({
						content: [{ type: "text", text: summary }],
						details: {
							mode,
							conversation_id: finalResult.conversation_id,
						},
					});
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
				if (signal?.aborted) {
					stopChild();
				} else {
					signal?.addEventListener("abort", onAbort, { once: true });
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
						if (typeof su.text_delta === "string") {
							streamedText += su.text_delta;
							emitUpdate(`agy (${mode}) working...`);
						} else if (typeof su.step_type === "string" && su.step_type !== "user_input" && su.step_type !== "agent_response") {
							emitUpdate(`agy (${mode}) · ${su.step_type}`);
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
						emitUpdate(`agy (${mode}) working...`);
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
					signal?.removeEventListener("abort", onAbort);
					if (stdoutBuf.trim()) handleLine(stdoutBuf);

					if (signal?.aborted) {
						resolve({
							content: [{ type: "text", text: "status: CANCELED\nagy task was interrupted." }],
							details: { mode, status: "CANCELED", conversation_id: finalResult.conversation_id },
							isError: true,
						});
						return;
					}
					if (err) {
						resolve({
							content: [{ type: "text", text: `Failed to run agy: ${err.message}` }],
							details: { mode, status: "ERROR" },
							isError: true,
						});
						return;
					}

					const ok = code === 0 && (!finalResult.status || finalResult.status === "SUCCESS");
					if (finalResult.usage) {
						appendAgyUsage(params.model || "default", finalResult.usage);
					}
					let text = formatResult(finalResult, streamedText);
					if (!ok && stderrTail.trim()) {
						text = `${text}\n\nstderr:\n${stderrTail.trim()}`;
					}
					resolve({
						content: [{ type: "text", text }],
						details: {
							mode,
							exitCode: code,
							status: finalResult.status ?? (ok ? "SUCCESS" : "ERROR"),
							conversation_id: finalResult.conversation_id,
							duration_seconds: finalResult.duration_seconds,
							num_turns: finalResult.num_turns,
							usage: finalResult.usage,
						},
						isError: !ok,
					});
				};

				child.on("error", (err) => finish(null, err));
				child.on("close", (code) => finish(code));
			});
		},
	});
}
