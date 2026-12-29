/**
 * ---
 * name: agy-branch
 * description: Session branch conversation tracking and cross-model prompt recap helpers for agy.
 * version: "1.0.0"
 * updated: "2026.12.29"
 * ---
 */

import type { Message, TextContent, TranscriptContext } from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { CONVERSATION_ID } from "./cli.ts";

export const RESET_ENTRY = "agy-state";
export const LOST_CONVERSATION = "agy-conversation-lost";
export const MAX_RECAP_CHARS = 12000;

export type BranchEntry = ReturnType<ExtensionContext["sessionManager"]["getBranch"]>[number];

export function conversationId(entry: BranchEntry): string | undefined {
	const id = entry.type === "message" && entry.message.role === "assistant" && entry.message.provider === "agy"
		? entry.message.responseId
		: entry.type === "custom_message" && entry.customType === "agy"
			? (entry.details as { conversation_id?: unknown } | undefined)?.conversation_id
			: undefined;
	return typeof id === "string" && CONVERSATION_ID.test(id) ? id : undefined;
}

export function parseTimestamp(value: unknown, fallback: number): number {
	const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
	return Number.isFinite(parsed) ? parsed : fallback;
}

export function readBranch(ctx: ExtensionContext) {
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

export function textOf(message: Message): string {
	return typeof message.content === "string" ? message.content
		: message.content.filter((block): block is TextContent => block.type === "text").map((block) => block.text).join("\n");
}

export function preparePrompt(context: TranscriptContext, branch?: ReturnType<typeof readBranch>): string {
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
