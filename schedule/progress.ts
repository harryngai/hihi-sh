/**
 * ---
 * name: schedule-progress
 * description: Report explicit task milestones and Pi lifecycle events on schedule stderr.
 * version: "1.23.0"
 * updated: "2026.12.25"
 * ---
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const name = (value: string) => value.replace(/[^a-zA-Z0-9_.:/-]/g, "_").slice(0, 96);
const pad = (n: number) => String(n).padStart(2, "0");

// Only explicit, single-line progress text is public. Never inspect model deltas,
// shell output or other tools' arguments/results to infer a task milestone.
function field(value: string) {
    if (!value.trim() || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)) {
        throw new Error("Use a single non-empty line without control characters.");
    }
    return value.trim();
}

export default function (pi: ExtensionAPI) {
    const started = Date.now();
    let lastVisible = started;
    let turn = 0;
    function report(source: "agent" | "pi" | "pi:debug", event: string) {
        const now = Date.now();
        if (source !== "pi:debug") lastVisible = now;
        const s = Math.max(0, Math.floor((now - started) / 1000));
        const hours = s >= 3600 ? `${Math.floor(s / 3600)}:` : "";
        process.stderr.write(`[${source} ${hours}${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}] ${event}\n`);
    }
    function activity(event: string) {
        if (Date.now() - lastVisible >= 30000) report("pi", event);
    }

    pi.registerTool({
        name: "progress",
        label: "Schedule progress",
        description: "Log a short, public task milestone. Include completed and total together only for measured work. Set warning for a problem needing attention.",
        promptSnippet: "Report a stage and short status to the schedule log",
        promptGuidelines: [
            "On long scheduled tasks, use progress at major stage changes or verified milestones, alongside independent work when possible. Do not create a progress file or report every tool call.",
            "Keep progress free of secrets, private data, raw commands, output and reasoning. Never invent counts or claim unverified success.",
        ],
        executionMode: "parallel",
        parameters: Type.Object({
            stage: Type.String({ minLength: 1, maxLength: 40 }),
            message: Type.String({ minLength: 1, maxLength: 160 }),
            completed: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
            total: Type.Optional(Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
            warning: Type.Optional(Type.Boolean()),
        }, { additionalProperties: false }),
        async execute(_, { stage, message, completed, total, warning }) {
            let counts = "";
            if (completed !== undefined || total !== undefined) {
                if (completed === undefined || total === undefined || completed > total) {
                    throw new Error("Omit both counts or provide 0 <= completed <= total.");
                }
                counts = ` · ${completed}/${total}`;
            }
            report("agent", `${warning ? "warning: " : ""}${field(stage)} · ${field(message)}${counts}`);
            return { content: [{ type: "text", text: "Logged" }], details: {} };
        },
    });

    pi.on("agent_start", (_, ctx) => {
        const model = ctx.model;
        report("pi", model ? `model ${name(model.provider)}/${name(model.id)}` : "agent started");
    });
    pi.on("turn_start", () => {
        report("pi:debug", `turn ${++turn} · waiting for model`);
        activity("waiting for model");
    });
    pi.on("message_update", () => activity("receiving model response"));
    pi.on("tool_execution_start", e => report("pi:debug", `${name(e.toolName)} started`));
    pi.on("tool_execution_update", e => activity(`${name(e.toolName)} producing output`));
    pi.on("tool_execution_end", e => {
        const duration = e.durationMs == null ? "" : ` (${e.durationMs}ms)`;
        const tool = name(e.toolName);
        if (e.isError) report("pi", `warning: ${tool} failed${duration}`);
        else report("pi:debug", `${tool} finished${duration}`);
    });
    pi.on("agent_settled", e => report("pi:debug", e.aborted ? "agent interrupted" : "agent finished"));
}
