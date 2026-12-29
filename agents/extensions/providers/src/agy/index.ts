/**
 * ---
 * name: agy
 * description: Use the official Antigravity CLI as a Pi provider and delegation tool.
 * version: "2.2.0"
 * updated: "2026.12.29"
 * ---
 */

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
	createAssistantMessageEventStream,
	type AssistantMessage,
	type TextContent,
	type ThinkingContent,
} from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext, ProviderConfig } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { LOST_CONVERSATION, preparePrompt, readBranch, RESET_ENTRY } from "./branch.ts";
import {
	type AgyMode,
	type AgyStep,
	CONVERSATION_ID,
	DEFAULT_TIMEOUT_SECONDS,
	findAgyBinary,
	fmtDur,
	formatStepsSummary,
	listAgyModels,
	MAX_TIMEOUT_SECONDS,
	MODEL_ID,
	type ModelCatalogEntry,
	nonNeg,
	parseModelList,
	RETRYABLE_ERROR_RE,
	runAgy,
	truncateText,
	ZERO_COST,
} from "./cli.ts";

const MODEL_CACHE_TTL_MS = 60 * 60 * 1000;
const MAX_STORED_STEPS = 100;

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

interface Catalog {
	updatedAt: number;
	models: ModelCatalogEntry[];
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

async function pickMode(ctx: ExtensionContext, current: AgyMode): Promise<{ mode: AgyMode; save: boolean } | undefined> {
	if (typeof ctx.ui?.select !== "function") return undefined;
	const savedMode = loadSavedDefaults().mode ?? "plan";
	const modes: AgyMode[] = ["plan", "execute"];
	const labels = modes.map((m) => {
		const tags = [savedMode === m ? "[default]" : "", current === m ? "*" : ""].filter(Boolean).join(" ");
		return tags ? `${m}  ${tags}` : m;
	});
	const picked = await ctx.ui.select("agy mode", labels);
	const idx = picked ? labels.indexOf(picked) : -1;
	if (idx < 0) return undefined;
	const mode = modes[idx];
	const save = typeof ctx.ui.confirm === "function"
		? await ctx.ui.confirm("Save as default?", `Use "${mode}" as the default for new sessions?`)
		: false;
	return { mode, save };
}

export default async function (pi: ExtensionAPI) {
	const agyBin = findAgyBinary();
	if (!agyBin) return;

	const saved = loadSavedDefaults();
	let mode = saved.mode ?? "plan";
	let activeCtx: ExtensionContext | undefined;
	const cachePath = path.join(path.dirname(userSettingsPath()), "agy-models-cache.json");
	const cached = readJsonFile<Catalog>(cachePath);
	let catalog: Catalog = cached && Number.isFinite(cached.updatedAt) && Array.isArray(cached.models)
		? { updatedAt: cached.updatedAt, models: cached.models.filter((model) =>
			model && typeof model.id === "string" && MODEL_ID.test(model.id) && typeof model.name === "string") }
		: { updatedAt: 0, models: [] };
	let refreshing: Promise<void> | undefined;
	const refreshCatalog = (signal?: AbortSignal) => refreshing ??= (async () => {
		const res = await listAgyModels(agyBin, signal);
		if (res.isError || signal?.aborted) return;
		const parsed = parseModelList(res.text);
		if (!parsed.length) return;
		catalog = { updatedAt: Date.now(), models: parsed };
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
						output.usage.input = nonNeg(usage.input_tokens);
						output.usage.output = nonNeg(usage.output_tokens);
						output.usage.cacheRead = nonNeg(usage.cache_read_tokens);
						output.usage.reasoning = nonNeg(usage.thinking_tokens);
						output.usage.totalTokens = nonNeg(usage.total_tokens) || output.usage.input + output.usage.output + output.usage.cacheRead;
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
					const picked = await pickMode(ctx, mode);
					if (!picked) return;
					mode = picked.mode;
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
			const usedModel = params.model ?? saved.model ?? "default";
			const res = await runAgy(agyBin, {
				prompt: params.prompt,
				mode: toolMode,
				conversation_id: params.conversation_id,
				model: usedModel === "default" ? undefined : usedModel,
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
			if (res.details.usage && typeof pi.appendUsage === "function") {
				const input = nonNeg(res.details.usage.input_tokens);
				const output = nonNeg(res.details.usage.output_tokens);
				const cacheRead = nonNeg(res.details.usage.cache_read_tokens);
				const reasoning = nonNeg(res.details.usage.thinking_tokens);
				const totalTokens = nonNeg(res.details.usage.total_tokens) || input + output + cacheRead;
				if (totalTokens > 0) {
					pi.appendUsage({
						kind: "agy-tool",
						provider: "agy",
						model: usedModel,
						usage: {
							input,
							output,
							cacheRead,
							cacheWrite: 0,
							reasoning,
							totalTokens,
							cost: { ...ZERO_COST, total: 0 },
						},
					});
				}
			}
			return {
				content: [{ type: "text", text: res.text }],
				details: { ...res.details, model: usedModel },
				isError: res.isError,
			};
		},
	});
}
