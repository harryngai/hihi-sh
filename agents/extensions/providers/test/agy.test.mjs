// ---
// name: agy.test.mjs
// description: Standalone package discovery, mock official agy CLI, provider, and usage tests.
// version: 1.0.2
// updated: 2026.12.29
// ---
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const pkgDir = fileURLToPath(new URL("..", import.meta.url));
const extRoot = path.dirname(pkgDir);
const loaderUrl = "/usr/local/lib/node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/loader.js";

function makeTempDir(prefix) {
	// Container /tmp may be mounted noexec; place mock executable under a disposable folder.
	return fs.mkdtempSync(path.join(process.cwd(), `.${prefix}`));
}

function copyPackageWithMockBin(destPkg, mockBin) {
	fs.cpSync(pkgDir, destPkg, { recursive: true });
	const cliPath = path.join(destPkg, "src/agy/cli.ts");
	const original = fs.readFileSync(cliPath, "utf8");
	const patched = original.replace('["/usr/local/bin/agy"]', `[${JSON.stringify(mockBin)}]`);
	assert.notEqual(patched, original);
	fs.writeFileSync(cliPath, patched);
}

function writeMockAgy(binPath, logPath) {
	fs.writeFileSync(
		binPath,
		`#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
if (process.env.PI_AGY_SUBPROCESS !== '1') process.exit(9);
if (args[0] === 'models') {
  console.log('cli-model\\tCLI Model');
  process.exit(0);
}
const prompt = args[args.indexOf('-p') + 1] || '';
const id = args.includes('--conversation') ? args[args.indexOf('--conversation') + 1] : 'conv-' + process.pid;
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ args, prompt, id }) + '\\n');
const emit = (o) => console.log(JSON.stringify(o));

if (prompt.includes('AUTH_FAIL')) {
  emit({ event: 'result', result: { status: 'ERROR', error: 'Not logged in. Run agy login.' } });
  process.exit(1);
}
if (prompt.includes('STEP_TIMEOUT')) {
  emit({ event: 'step_update', step_update: { conversation_id: id, step_index: 1, step_type: 'tool', state: 'DONE', tool_name: 'Bash', tool_info: { parameters: { CommandLine: 'npm test' } } } });
  emit({ event: 'result', result: { status: 'ERROR', conversation_id: id, error: 'request timeout after 300s' } });
  process.exit(1);
}
emit({ event: 'step_update', step_update: { conversation_id: id, step_index: 0, step_type: 'user_input', state: 'DONE' } });
emit({ event: 'step_update', step_update: { conversation_id: id, step_index: 1, step_type: 'tool', state: 'DONE', duration_seconds: 0.4, tool_name: 'Read', tool_info: { name: 'Read', parameters: { Path: '/home/hihi/README.md' } } } });
emit({ event: 'step_update', step_update: { conversation_id: id, step_index: 2, step_type: 'agent_response', state: 'ACTIVE', text_delta: 'Hello ' } });
emit({ event: 'step_update', step_update: { conversation_id: id, step_index: 2, step_type: 'agent_response', state: 'DONE', text_delta: 'Hello world' } });
emit({ event: 'result', result: { status: 'SUCCESS', conversation_id: id, response: 'Hello world', duration_seconds: 1.2, num_turns: 1, usage: { input_tokens: 12, output_tokens: 5, thinking_tokens: 2, total_tokens: 17 } } });
`,
		{ mode: 0o700 },
	);
}

test("@hihi-sh/pi-providers auto-discovers both extensions and works cleanly without hihi", async () => {
	const dir = makeTempDir("pi-providers-test-");
	const config = path.join(dir, "config");
	const extDir = path.join(config, "extensions");
	const destPkg = path.join(extDir, "providers");
	const sessions = path.join(dir, "sessions");
	const workDir = path.join(dir, "work");
	const bin = path.join(dir, "agy");
	const log = path.join(dir, "calls.jsonl");
	const prevAgentDir = process.env.PI_CODING_AGENT_DIR;

	try {
		fs.mkdirSync(extDir, { recursive: true });
		fs.mkdirSync(sessions, { recursive: true });
		fs.mkdirSync(workDir, { recursive: true });
		writeMockAgy(bin, log);
		copyPackageWithMockBin(destPkg, bin);

		const env = Object.fromEntries(
			Object.entries(process.env).filter(([k]) => !k.startsWith("PI_") && !k.startsWith("HIHI_")),
		);
		Object.assign(env, {
			HOME: dir,
			PI_CODING_AGENT_DIR: config,
			PI_CODING_AGENT_SESSION_DIR: sessions,
			OLLAMA_MODELS: "qwen3:8b",
		});
		const baseArgs = ["--no-context-files", "--no-skills", "--no-prompt-templates"];

		// 1. Auto-discovery registers agy + ollama/lmstudio from package.json
		const modelsOut = execFileSync("pi", [...baseArgs, "--list-models"], {
			cwd: workDir,
			env,
			encoding: "utf8",
			timeout: 25000,
		});
		assert.match(modelsOut, /agy\s+cli-model/);
		assert.match(modelsOut, /ollama\s+qwen3:8b/);
		assert.equal(JSON.parse(fs.readFileSync(path.join(config, "agy-models-cache.json"), "utf8")).models[0].id, "cli-model");

		// 2. Immediate auth error exits non-zero (1)
		const failRun = spawnSync("pi", [...baseArgs, "--model", "agy/cli-model", "-p", "AUTH_FAIL"], {
			cwd: workDir,
			env,
			encoding: "utf8",
			timeout: 25000,
		});
		assert.equal(failRun.status, 1, failRun.stderr);
		assert.match(failRun.stderr, /Not logged in/);

		// 3. Normal turn writes native JSONL (thinking before text + tool_summary) and does NOT create .hihi/
		const okRun = spawnSync("pi", [...baseArgs, "--model", "agy/cli-model", "-p", "normal check"], {
			cwd: workDir,
			env,
			encoding: "utf8",
			timeout: 25000,
		});
		assert.equal(okRun.status, 0, okRun.stderr);
		assert.equal(okRun.stdout.trim(), "Hello world");
		assert.equal(fs.existsSync(path.join(workDir, ".hihi")), false);

		const sessionFile = fs
			.readdirSync(sessions)
			.filter((f) => f.endsWith(".jsonl"))
			.map((f) => path.join(sessions, f))
			.find((f) => fs.readFileSync(f, "utf8").includes("Hello world"));
		assert.ok(sessionFile);
		const entries = fs.readFileSync(sessionFile, "utf8").trim().split("\n").map(JSON.parse);
		const asst = entries.find((e) => e.type === "message" && e.message.role === "assistant")?.message;
		assert.ok(asst);
		assert.equal(asst.content[0].type, "thinking");
		assert.equal(asst.content[1].type, "text");
		assert.equal(asst.content[1].text, "Hello world");
		const sig = JSON.parse(asst.content[0].thinkingSignature.slice("agy-steps-v1:".length));
		assert.equal(sig.steps.find((s) => s.tool_name === "Read")?.tool_summary, "/home/hihi/README.md");

		// 4. Resume passes --conversation <id>
		const resumeRun = spawnSync("pi", [...baseArgs, "--session", sessionFile, "-p", "follow up"], {
			cwd: workDir,
			env,
			encoding: "utf8",
			timeout: 25000,
		});
		assert.equal(resumeRun.status, 0, resumeRun.stderr);
		const calls = fs.readFileSync(log, "utf8").trim().split("\n").map(JSON.parse);
		assert.ok(calls.at(-1).args.includes("--conversation"));
		assert.ok(calls.at(-1).args.includes(asst.responseId));

		// 5. Loader check: package manifest entries + onResponse + timeout no-retry + delegation tool appendUsage + usage.ts tool_result
		process.env.PI_CODING_AGENT_DIR = config;
		const prevCwd = process.cwd();
		const { loadExtensions } = await import(loaderUrl);
		fs.copyFileSync(path.join(extRoot, "usage.ts"), path.join(extDir, "usage.ts"));
		const prevUsageDir = process.env.HIHI_USAGE_DIR;
		const usageDir = path.join(dir, "usage-out");
		process.env.HIHI_USAGE_DIR = usageDir;
		process.chdir(workDir);
		try {
			const loaded = await loadExtensions(
				[
					path.join(destPkg, "src/agy/index.ts"),
					path.join(destPkg, "src/local-providers.ts"),
					path.join(extDir, "usage.ts"),
				],
				workDir,
			);
			assert.deepEqual(loaded.errors, []);
			const agyExt = loaded.extensions.find((e) => e.tools.has("agy"));
			const usageExt = loaded.extensions.find((e) => e.handlers.has("tool_result"));
			assert.ok(agyExt && usageExt);

			const appendedUsage = [];
			loaded.runtime.appendUsage = (record) => appendedUsage.push(record);

			const provider = loaded.runtime.pendingProviderRegistrations.find((r) => r.name === "agy").config;
			const ctx = {
				cwd: workDir,
				model: { provider: "agy", id: "cli-model" },
				isIdle: () => true,
				ui: { setStatus() { throw new Error("no ui"); }, notify() {} },
				sessionManager: { getSessionId: () => "s-direct", getBranch: () => [], getEntries: () => [] },
			};
			await agyExt.handlers.get("turn_start")[0]({}, ctx);
			const order = [];
			const stream = provider.streamSimple(
				{ provider: "agy", id: "cli-model", api: "agy-cli" },
				{ messages: [{ role: "user", content: "STEP_TIMEOUT", timestamp: Date.now() }] },
				{ sessionId: "s-direct", onResponse: (r) => order.push(`onResponse:${r.status}`) },
			);
			for await (const ev of stream) {
				if (ev.type === "start") order.push("start");
			}
			const timeoutMsg = await stream.result();
			assert.deepEqual(order, ["onResponse:200", "start"]);
			assert.equal(timeoutMsg.stopReason, "stop");

			// Delegation tool validates flags, calls pi.appendUsage, and usage.ts writes once on tool_result
			const agyTool = agyExt.tools.get("agy").definition;
			const bad = await agyTool.execute("t-bad", { prompt: "x", model: "--bad" }, undefined, undefined, ctx);
			assert.equal(bad.isError, true);

			const toolRes = await agyTool.execute("t-ok", { prompt: "delegate check", model: "cli-model" }, undefined, undefined, ctx);
			assert.equal(toolRes.isError, false);
			assert.equal(toolRes.details.model, "cli-model");
			assert.equal(appendedUsage.length, 1);
			assert.equal(appendedUsage[0].kind, "agy-tool");
			assert.equal(appendedUsage[0].usage.totalTokens, 17);

			await usageExt.handlers.get("tool_result")[0]({ toolName: "agy", input: { model: "cli-model" }, details: toolRes.details }, ctx);
			const usageRows = fs.readFileSync(path.join(usageDir, "usage.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
			assert.deepEqual(usageRows.map((r) => [r.source, r.model, r.thinking, r.total]), [["agy", "cli-model", 2, 17]]);
		} finally {
			process.chdir(prevCwd);
			if (prevUsageDir === undefined) delete process.env.HIHI_USAGE_DIR;
			else process.env.HIHI_USAGE_DIR = prevUsageDir;
		}
	} finally {
		if (prevAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = prevAgentDir;
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
