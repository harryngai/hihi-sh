/**
 * ---
 * name: session-title
 * description: Auto-generate concise AI titles for untitled Pi chat sessions using openai-codex/gpt-6.3-astra (with fallback) and throttle-backfill older untitled sessions into session_info records.
 * version: "1.1.0"
 * updated: "2026.12.30"
 * ---
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const TITLE_MAX_CHARS = 60;
const SNIPPET_MAX_CHARS = 500;
const MAX_BACKFILL_PER_START = 5;
const BACKFILL_DELAY_MS = 1200;
const BACKFILL_STEP_DELAY_MS = 800;
const GENERATE_TIMEOUT_MS = 15000;
const TITLE_MAX_TOKENS = 256;
const DEFAULT_TITLE_MODEL = "openai-codex/gpt-6.3-astra";
const TITLE_WINDOW_BYTES = 64 * 1024;
const SESSION_FILE_RE = /^[A-Za-z0-9._-]+\.jsonl$/;

const SYSTEM_PROMPT = [
	"Generate a concise chat session title from the first exchange.",
	"Reply with the title only on a single line.",
	"Use the same language as the conversation.",
	"Target 4 to 8 words (or under 20 CJK characters).",
	"Do not use quotes, markdown formatting, prefixes like 'Title:', or trailing punctuation.",
].join(" ");

export interface SessionExchange {
	user: string;
	assistant: string;
	hasName: boolean;
	name: string;
	lastId: string | null;
}

interface RawSessionRecord {
	type?: string;
	id?: string;
	name?: string;
	customType?: string;
	display?: boolean;
	details?: {
		role?: string;
		response?: string;
	};
	content?: unknown;
	message?: {
		role?: string;
		content?: unknown;
	};
}

export function extractContentText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const part of content) {
		if (!part || typeof part !== "object") continue;
		const p = part as { type?: string; text?: string };
		if (p.type === "text" && typeof p.text === "string" && p.text.trim()) {
			parts.push(p.text);
		}
	}
	return parts.join("\n");
}

export function compactSnippet(raw: string, maxChars = SNIPPET_MAX_CHARS): string {
	const withoutCode = raw.replace(/```[\s\S]*?```/g, " [code] ");
	const normalized = withoutCode.replace(/\s+/g, " ").trim();
	if (!normalized) return "";
	return normalized.length > maxChars ? normalized.slice(0, maxChars) : normalized;
}

export function sanitizeTitle(raw: string, maxChars = TITLE_MAX_CHARS): string {
	if (typeof raw !== "string") return "";
	const firstLine = raw
		.split(/\r?\n/)
		.map((l) => l.trim())
		.find(Boolean);
	if (!firstLine) return "";
	let cleaned = firstLine
		.replace(/^(?:title|標題|标题)\s*[:：]\s*/i, "")
		.replace(/^[-*#>\s]+/, "")
		.replace(/^["'“”‘’「」『』《》`]+/, "")
		.replace(/[。.!?！？;；:："'“”‘’「」『』《》`]+$/, "")
		.replace(/\s+/g, " ")
		.trim();
	if (!cleaned) return "";
	if (cleaned.length > maxChars) {
		cleaned = cleaned.slice(0, maxChars).trim();
	}
	return cleaned;
}

export function extractExchangeFromEntries(entries: unknown[]): SessionExchange {
	let user = "";
	let assistant = "";
	let hasName = false;
	let name = "";
	let lastId: string | null = null;

	for (const item of entries) {
		if (!item || typeof item !== "object") continue;
		const obj = item as RawSessionRecord;
		if (typeof obj.id === "string" && obj.id) {
			lastId = obj.id;
		}
		if (obj.type === "session_info" && typeof obj.name === "string") {
			const trimmed = obj.name.trim();
			name = trimmed;
			hasName = trimmed.length > 0;
		} else if (obj.type === "message" && obj.message) {
			const role = obj.message.role;
			if (!user && role === "user") {
				user = compactSnippet(extractContentText(obj.message.content));
			} else if (!assistant && role === "assistant") {
				assistant = compactSnippet(extractContentText(obj.message.content));
			}
		} else if (obj.type === "custom_message" && obj.customType === "agy" && obj.display !== false) {
			const txt = extractContentText(obj.content).trim();
			if (!user && obj.details?.role === "prompt") {
				user = compactSnippet(txt.replace(/^>\s?/, ""));
			} else if (!assistant && obj.details?.role !== "prompt") {
				const reply =
					typeof obj.details?.response === "string" && obj.details.response.trim()
						? obj.details.response
						: txt;
				assistant = compactSnippet(reply);
			}
		}
	}

	return { user, assistant, hasName, name, lastId };
}

export function parseSessionLines(text: string): unknown[] {
	const entries: unknown[] = [];
	for (const line of text.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		try {
			const parsed = JSON.parse(trimmed);
			if (parsed && typeof parsed === "object") entries.push(parsed);
		} catch {
			// Skip partial or malformed lines at window boundaries
		}
	}
	return entries;
}

export async function readSessionWindow(filePath: string, tailOnly = false): Promise<string> {
	const flags =
		fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);
	const fd = await fs.promises.open(filePath, flags);
	try {
		const st = await fd.stat();
		if (!st.isFile()) throw new Error("not a regular session file");
		const readSlice = async (start: number, length: number) => {
			const buf = Buffer.alloc(length);
			const { bytesRead } = await fd.read(buf, 0, length, start);
			return buf.toString("utf8", 0, bytesRead);
		};
		if (st.size <= 2 * TITLE_WINDOW_BYTES) {
			return readSlice(0, st.size);
		}
		const tail = await readSlice(st.size - TITLE_WINDOW_BYTES, TITLE_WINDOW_BYTES);
		const end = tail.slice(tail.indexOf("\n") + 1);
		if (tailOnly) return end;
		const head = await readSlice(0, TITLE_WINDOW_BYTES);
		return head.slice(0, head.lastIndexOf("\n") + 1) + end;
	} finally {
		await fd.close();
	}
}

export async function appendSessionNameIfEmpty(filePath: string, nextName: string): Promise<boolean> {
	const cleaned = sanitizeTitle(nextName);
	if (!cleaned) return false;
	const tailText = await readSessionWindow(filePath, true);
	const tailEntries = parseSessionLines(tailText);
	const state = extractExchangeFromEntries(tailEntries);
	if (state.hasName || (tailText.length > 0 && !state.lastId)) {
		return false;
	}
	const entry = JSON.stringify({
		type: "session_info",
		id: crypto.randomBytes(4).toString("hex"),
		parentId: state.lastId,
		timestamp: new Date().toISOString(),
		name: cleaned,
	});
	const prefix = tailText.length > 0 && !tailText.endsWith("\n") ? "\n" : "";
	const flags =
		fs.constants.O_WRONLY |
		fs.constants.O_APPEND |
		(fs.constants.O_NOFOLLOW ?? 0) |
		(fs.constants.O_NONBLOCK ?? 0);
	await fs.promises.appendFile(filePath, `${prefix}${entry}\n`, { flag: flags, encoding: "utf8" });
	return true;
}

export async function backfillUntitledSessions(options: {
	sessionDir: string;
	activeFile?: string;
	attempted: Set<string>;
	generate: (exchange: SessionExchange) => Promise<string>;
	signal: AbortSignal;
	maxItems?: number;
	stepDelayMs?: number;
}): Promise<number> {
	const {
		sessionDir,
		activeFile,
		attempted,
		generate,
		signal,
		maxItems = MAX_BACKFILL_PER_START,
		stepDelayMs = BACKFILL_STEP_DELAY_MS,
	} = options;
	if (!sessionDir || signal.aborted) return 0;

	let dirEntries: fs.Dirent[];
	try {
		dirEntries = await fs.promises.readdir(sessionDir, { withFileTypes: true });
	} catch {
		return 0;
	}

	const activeBase = activeFile ? path.basename(activeFile) : "";
	const candidates: Array<{ file: string; full: string; mtimeMs: number }> = [];
	for (const d of dirEntries) {
		if (!d.isFile() || !SESSION_FILE_RE.test(d.name)) continue;
		if (d.name === activeBase || attempted.has(d.name)) continue;
		const full = path.join(sessionDir, d.name);
		try {
			const st = await fs.promises.stat(full);
			candidates.push({ file: d.name, full, mtimeMs: st.mtimeMs });
		} catch {
			// Skip unreadable entries
		}
	}

	candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);

	let renamed = 0;
	let processed = 0;
	for (const item of candidates) {
		if (signal.aborted || processed >= maxItems) break;
		let exchange: SessionExchange;
		try {
			const content = await readSessionWindow(item.full, false);
			exchange = extractExchangeFromEntries(parseSessionLines(content));
		} catch {
			attempted.add(item.file);
			continue;
		}
		if (exchange.hasName) continue;
		if (!exchange.user || !exchange.assistant) {
			attempted.add(item.file);
			continue;
		}

		attempted.add(item.file);
		processed++;
		try {
			const rawTitle = await generate(exchange);
			if (signal.aborted) break;
			if (await appendSessionNameIfEmpty(item.full, rawTitle)) {
				renamed++;
			}
		} catch {
			// Silent fallback: leave the session unnamed so preview continues to work
		}

		if (processed < maxItems && stepDelayMs > 0 && !signal.aborted) {
			await delay(stepDelayMs, signal);
		}
	}

	return renamed;
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal?.aborted) return resolve();
		const timer = setTimeout(resolve, ms);
		signal?.addEventListener(
			"abort",
			() => {
				clearTimeout(timer);
				resolve();
			},
			{ once: true },
		);
	});
}

function withTimeout(parentSignal: AbortSignal | undefined, ms: number): {
	signal: AbortSignal;
	cleanup: () => void;
} {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), ms);
	const onAbort = () => controller.abort();
	if (parentSignal) {
		if (parentSignal.aborted) controller.abort();
		else parentSignal.addEventListener("abort", onAbort, { once: true });
	}
	return {
		signal: controller.signal,
		cleanup: () => {
			clearTimeout(timer);
			parentSignal?.removeEventListener("abort", onAbort);
		},
	};
}

function parseModelSpec(spec: string): { provider: string; modelId: string } | null {
	const trimmed = spec.trim();
	const slash = trimmed.indexOf("/");
	if (slash <= 0 || slash >= trimmed.length - 1) return null;
	return {
		provider: trimmed.slice(0, slash).trim(),
		modelId: trimmed.slice(slash + 1).trim(),
	};
}

export function resolveTitleModel(ctx: {
	model?: { provider?: string; id?: string } | null;
	modelRegistry?: {
		find?: (provider: string, modelId: string) => unknown;
		hasConfiguredAuth?: (model: unknown) => boolean;
	};
}): { provider?: string; id?: string } | null {
	const rawSpec = process.env.HIHI_TITLE_MODEL?.trim() || DEFAULT_TITLE_MODEL;
	const parsed = parseModelSpec(rawSpec);
	const registry = ctx.modelRegistry;
	if (parsed && typeof registry?.find === "function") {
		try {
			const candidate = registry.find(parsed.provider, parsed.modelId) as
				| { provider?: string; id?: string }
				| undefined
				| null;
			if (candidate) {
				const canAuth =
					typeof registry.hasConfiguredAuth !== "function" ||
					registry.hasConfiguredAuth(candidate);
				if (canAuth) return candidate;
			}
		} catch {
			// Fall back to active session model below
		}
	}
	return ctx.model || null;
}

function logFailure(reason: string, modelLabel?: string) {
	try {
		const baseDir = process.env.HIHI_USAGE_DIR?.trim() || path.join(process.env.HOME || "", ".hihi");
		if (!baseDir) return;
		fs.mkdirSync(baseDir, { recursive: true, mode: 0o700 });
		const logPath = path.join(baseDir, "session-title.log");
		const safeReason = reason.replace(/\s+/g, " ").trim().slice(0, 200);
		const tag = modelLabel ? ` [${modelLabel}]` : "";
		fs.appendFileSync(logPath, `${new Date().toISOString()}${tag} ${safeReason}\n`, {
			encoding: "utf8",
			mode: 0o600,
		});
	} catch {
		// Never interrupt the session if logging fails
	}
}

async function generateTitleWithModel(
	ctx: ExtensionContext,
	exchange: SessionExchange,
	parentSignal?: AbortSignal,
): Promise<string> {
	const model = resolveTitleModel(ctx as unknown as Parameters<typeof resolveTitleModel>[0]);
	if (!model || !exchange.user || !exchange.assistant) return "";
	const modelLabel = `${model.provider || "unknown"}/${model.id || "unknown"}`;
	const prompt = `User: ${exchange.user}\n\nAssistant: ${exchange.assistant}`;
	const { signal, cleanup } = withTimeout(parentSignal, GENERATE_TIMEOUT_MS);
	try {
		const contextPayload = {
			systemPrompt: SYSTEM_PROMPT,
			messages: [
				{
					role: "user",
					content: [{ type: "text", text: prompt }],
					timestamp: Date.now(),
				},
			],
		};
		const options = {
			maxTokens: TITLE_MAX_TOKENS,
			signal,
		};
		const registry = ctx.modelRegistry as {
			streamSimple?: (
				m: unknown,
				c: typeof contextPayload,
				o: typeof options,
			) => { result: () => Promise<{ stopReason?: string; errorMessage?: string; content?: unknown }> };
			complete?: (
				m: unknown,
				c: typeof contextPayload,
				o: typeof options,
			) => Promise<{ stopReason?: string; errorMessage?: string; content?: unknown }>;
		};

		let result: { stopReason?: string; errorMessage?: string; content?: unknown } | undefined;
		if (typeof registry?.streamSimple === "function") {
			const stream = registry.streamSimple(model, contextPayload, options);
			result = await stream.result();
		} else if (typeof registry?.complete === "function") {
			result = await registry.complete(model, contextPayload, options);
		} else {
			logFailure("no streamSimple/complete on modelRegistry", modelLabel);
			return "";
		}

		if (!result || result.stopReason === "error" || result.stopReason === "aborted") {
			logFailure(
				`stopReason=${result?.stopReason || "empty"}${result?.errorMessage ? `: ${result.errorMessage}` : ""}`,
				modelLabel,
			);
			return "";
		}
		const title = sanitizeTitle(extractContentText(result.content));
		if (!title) {
			logFailure(`empty text output (stopReason=${result.stopReason || "unknown"})`, modelLabel);
		}
		return title;
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		logFailure(msg, modelLabel);
		return "";
	} finally {
		cleanup();
	}
}

export default function (pi: ExtensionAPI) {
	const attemptedBackfill = new Set<string>();
	let currentAttempted = false;
	let currentInFlight = false;
	let shutdownController = new AbortController();

	const maybeNameCurrentSession = async (ctx: ExtensionContext) => {
		if (currentAttempted || currentInFlight) return;
		if (pi.getSessionName()?.trim()) {
			currentAttempted = true;
			return;
		}
		if (!resolveTitleModel(ctx as unknown as Parameters<typeof resolveTitleModel>[0])) return;
		const exchange = extractExchangeFromEntries(ctx.sessionManager.getEntries());
		if (exchange.hasName) {
			currentAttempted = true;
			return;
		}
		if (!exchange.user || !exchange.assistant) return;

		currentAttempted = true;
		currentInFlight = true;
		try {
			const title = await generateTitleWithModel(ctx, exchange, shutdownController.signal);
			if (!title || shutdownController.signal.aborted) return;
			// Re-check before writing so a manual rename always wins.
			if (pi.getSessionName()?.trim()) return;
			pi.setSessionName(title);
		} catch {
			// Never interrupt the active session on naming errors
		} finally {
			currentInFlight = false;
		}
	};

	pi.on("session_start", (_event, ctx) => {
		shutdownController.abort();
		shutdownController = new AbortController();
		currentAttempted = false;
		currentInFlight = false;

		const signal = shutdownController.signal;
		const sessionDir = ctx.sessionManager.getSessionDir?.() || "";
		const activeFile = ctx.sessionManager.getSessionFile?.() || "";

		void (async () => {
			await delay(BACKFILL_DELAY_MS, signal);
			if (signal.aborted) return;
			await maybeNameCurrentSession(ctx);
			if (signal.aborted || !sessionDir || !resolveTitleModel(ctx as unknown as Parameters<typeof resolveTitleModel>[0])) return;
			await backfillUntitledSessions({
				sessionDir,
				activeFile,
				attempted: attemptedBackfill,
				generate: (exchange) => generateTitleWithModel(ctx, exchange, signal),
				signal,
			});
		})();
	});

	pi.on("agent_end", (_event, ctx) => {
		void maybeNameCurrentSession(ctx);
	});

	pi.on("session_shutdown", () => {
		shutdownController.abort();
	});
}
