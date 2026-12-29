/**
 * ---
 * name: usage
 * description: Record token usage metadata from Pi turns and agy delegation tools to global hihi state and per-project .hihi/usage.jsonl.
 * version: "1.2.0"
 * updated: "2026.12.29"
 * ---
 */

import fs from "node:fs";
import path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

interface PiUsageShape {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
	reasoning?: number;
	totalTokens?: number;
	cost?: {
		input?: number;
		output?: number;
		cacheRead?: number;
		cacheWrite?: number;
		total?: number;
	};
}

interface AssistantMessageShape {
	role?: string;
	provider?: string;
	model?: string;
	usage?: PiUsageShape;
}

interface UsageEntry {
	ts: string;
	project: string;
	source: "pi" | "agy";
	provider: string;
	model: string;
	input: number;
	output: number;
	cache_read: number;
	cache_write: number;
	thinking: number;
	total: number;
	cost: number;
}

function usagePaths(): string[] {
	const paths: string[] = [];
	const globalDir = process.env.HIHI_USAGE_DIR?.trim();
	if (globalDir) {
		paths.push(path.join(globalDir, "usage.jsonl"));
	}
	const projectDir = path.join(process.cwd(), ".hihi");
	paths.push(path.join(projectDir, "usage.jsonl"));
	return paths;
}

function appendUsage(entry: UsageEntry) {
	const line = `${JSON.stringify(entry)}\n`;
	for (const filePath of usagePaths()) {
		try {
			const dir = path.dirname(filePath);
			fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
			fs.appendFileSync(filePath, line, { encoding: "utf8", mode: 0o600 });
		} catch {
			// Never interrupt the session if a usage log path is unavailable
		}
	}
}

function num(v: unknown): number {
	return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
}

export default function (pi: ExtensionAPI) {
	const project = process.env.HIHI_PROJECT?.trim() || path.basename(process.cwd()) || "unknown";

	pi.on("message_end", (event, ctx) => {
		const msg = (event as { message?: AssistantMessageShape })?.message;
		if (!msg || msg.role !== "assistant" || !msg.usage) return;

		const u = msg.usage;
		const input = num(u.input);
		const output = num(u.output);
		const cacheRead = num(u.cacheRead);
		const cacheWrite = num(u.cacheWrite);
		const thinking = num(u.reasoning);
		const total = num(u.totalTokens) || input + output + cacheRead + cacheWrite;
		if (total === 0) return;

		const componentCost =
			num(u.cost?.input) + num(u.cost?.output) + num(u.cost?.cacheRead) + num(u.cost?.cacheWrite);
		const cost = num(u.cost?.total) || componentCost;

		const provider =
			(typeof msg.provider === "string" && msg.provider) ||
			(typeof ctx.model?.provider === "string" && ctx.model.provider) ||
			"unknown";
		const model =
			(typeof msg.model === "string" && msg.model) ||
			(typeof ctx.model?.id === "string" && ctx.model.id) ||
			"unknown";

		appendUsage({
			ts: new Date().toISOString(),
			project,
			source: provider === "agy" ? "agy" : "pi",
			provider,
			model,
			input,
			output,
			cache_read: cacheRead,
			cache_write: cacheWrite,
			thinking,
			total,
			cost,
		});
	});

	pi.on("tool_result", (event) => {
		const ev = event as {
			toolName?: string;
			input?: { model?: unknown };
			details?: {
				model?: unknown;
				usage?: {
					input_tokens?: unknown;
					output_tokens?: unknown;
					cache_read_tokens?: unknown;
					thinking_tokens?: unknown;
					total_tokens?: unknown;
				};
			};
		};
		if (ev.toolName !== "agy" || !ev.details?.usage) return;
		const u = ev.details.usage;
		const input = num(u.input_tokens);
		const output = num(u.output_tokens);
		const cacheRead = num(u.cache_read_tokens);
		const thinking = num(u.thinking_tokens);
		const total = num(u.total_tokens) || input + output + cacheRead;
		if (total === 0) return;

		const model =
			(typeof ev.details.model === "string" && ev.details.model.trim()) ||
			(typeof ev.input?.model === "string" && ev.input.model.trim()) ||
			"default";

		appendUsage({
			ts: new Date().toISOString(),
			project,
			source: "agy",
			provider: "agy",
			model,
			input,
			output,
			cache_read: cacheRead,
			cache_write: 0,
			thinking,
			total,
			cost: 0,
		});
	});
}
