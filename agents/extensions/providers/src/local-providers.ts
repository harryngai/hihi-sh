/**
 * ---
 * name: local-providers
 * description: Preset Ollama and LM Studio providers for Pi, with user/project config and host auto-detection.
 * version: "1.25.0"
 * updated: "2026.12.30"
 * ---
 */

import dns from "node:dns/promises";
import fs from "node:fs";
import path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type ProviderId = "ollama" | "lmstudio";

interface UserModelEntry {
	id: string;
	name?: string;
	reasoning?: boolean;
	input?: ("text" | "image")[];
	contextWindow?: number;
	maxTokens?: number;
}

interface LocalProviderUserConfig {
	enabled?: boolean;
	baseUrl?: string;
	apiKey?: string;
	models?: (string | UserModelEntry)[];
}

interface SettingsShape {
	localProviders?: Partial<Record<ProviderId, LocalProviderUserConfig>>;
}

interface ProviderPreset {
	id: ProviderId;
	displayName: string;
	defaultPort: number;
	defaultApiKey: string;
	envPrefix: "OLLAMA" | "LMSTUDIO";
}

const PRESETS: ProviderPreset[] = [
	{
		id: "ollama",
		displayName: "Ollama",
		defaultPort: 11434,
		defaultApiKey: "ollama",
		envPrefix: "OLLAMA",
	},
	{
		id: "lmstudio",
		displayName: "LM Studio",
		defaultPort: 1234,
		defaultApiKey: "lm-studio",
		envPrefix: "LMSTUDIO",
	},
];

const ZERO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const DEFAULT_CONTEXT_WINDOW = 128000;
const DEFAULT_MAX_TOKENS = 16384;
const PROBE_TIMEOUT_MS = 1200;

function readJsonFile<T>(filePath: string): T | undefined {
	try {
		if (!fs.existsSync(filePath)) return undefined;
		return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
	} catch {
		return undefined;
	}
}

function readLayeredProviderConfig(id: ProviderId): LocalProviderUserConfig {
	const agentDir = process.env.PI_CODING_AGENT_DIR || path.join(process.env.HOME || "", ".pi", "agent");
	const userSettings = readJsonFile<SettingsShape>(path.join(agentDir, "settings.json"));
	const projectSettings = readJsonFile<SettingsShape>(path.join(process.cwd(), ".pi", "settings.json"));

	const userCfg = userSettings?.localProviders?.[id] ?? {};
	const projCfg = projectSettings?.localProviders?.[id] ?? {};

	return {
		...userCfg,
		...projCfg,
	};
}

function readContainerGatewayIp(): string | undefined {
	try {
		const content = fs.readFileSync("/proc/net/route", "utf8");
		const lines = content.trim().split(/\r?\n/).slice(1);
		let eth0Gateway: string | undefined;
		for (const line of lines) {
			const cols = line.trim().split(/\s+/);
			if (cols.length < 3) continue;
			const [iface, _dest, gwHex] = cols;
			if (!gwHex || gwHex === "00000000" || !/^[0-9A-Fa-f]{8}$/.test(gwHex)) continue;
			const bytes = [
				parseInt(gwHex.slice(6, 8), 16),
				parseInt(gwHex.slice(4, 6), 16),
				parseInt(gwHex.slice(2, 4), 16),
				parseInt(gwHex.slice(0, 2), 16),
			];
			const ip = bytes.join(".");
			if (iface === "eth0") return ip;
			if (!eth0Gateway && !iface.startsWith("wg")) eth0Gateway = ip;
		}
		return eth0Gateway;
	} catch {
		return undefined;
	}
}

async function resolveDefaultHost(): Promise<string> {
	const envHostIp = process.env.PI_LOCAL_HOST_IP?.trim() || process.env.HIHI_HOST_IP?.trim();
	if (envHostIp) return envHostIp;
	try {
		await dns.lookup("host.docker.internal");
		return "host.docker.internal";
	} catch {
		return readContainerGatewayIp() || "127.0.0.1";
	}
}

function normalizeBaseUrl(raw: string): string {
	const trimmed = raw.replace(/\/+$/, "");
	return trimmed.endsWith("/v1") ? trimmed : `${trimmed}/v1`;
}

function resolveEnvValue(raw: string | undefined): string | undefined {
	if (!raw) return undefined;
	const trimmed = raw.trim();
	if (!trimmed) return undefined;
	if (trimmed.startsWith("$") && !trimmed.startsWith("$$")) {
		const varName = trimmed.replace(/^\$\{?|\}?$/g, "");
		return process.env[varName]?.trim() || undefined;
	}
	return trimmed;
}

function toChatModel(entry: string | UserModelEntry) {
	if (typeof entry === "string") {
		const id = entry.trim();
		return {
			type: "chat" as const,
			id,
			name: id,
			reasoning: /r1|thinking|reasoning|qwq|o1|o3|gpt-oss/i.test(id),
			input: ["text"] as ("text" | "image")[],
			cost: ZERO_COST,
			contextWindow: DEFAULT_CONTEXT_WINDOW,
			maxTokens: DEFAULT_MAX_TOKENS,
		};
	}
	return {
		type: "chat" as const,
		id: entry.id,
		name: entry.name || entry.id,
		reasoning: entry.reasoning ?? /r1|thinking|reasoning|qwq|o1|o3|gpt-oss/i.test(entry.id),
		input: entry.input ?? (["text"] as ("text" | "image")[]),
		cost: ZERO_COST,
		contextWindow: entry.contextWindow ?? DEFAULT_CONTEXT_WINDOW,
		maxTokens: entry.maxTokens ?? DEFAULT_MAX_TOKENS,
	};
}

function parseEnvModels(raw: string | undefined): (string | UserModelEntry)[] | undefined {
	if (!raw) return undefined;
	const trimmed = raw.trim();
	if (!trimmed) return undefined;
	if (trimmed.startsWith("[")) {
		try {
			const parsed = JSON.parse(trimmed);
			if (Array.isArray(parsed)) return parsed;
		} catch {
			// Fall back to comma-separated list
		}
	}
	const items = trimmed
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
	return items.length > 0 ? items : undefined;
}

async function fetchLiveModels(baseUrl: string, apiKey: string, signal?: AbortSignal) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
	const onAbort = () => controller.abort();
	signal?.addEventListener("abort", onAbort, { once: true });

	try {
		const headers: Record<string, string> = {};
		if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
		const res = await fetch(`${baseUrl}/models`, {
			headers,
			signal: controller.signal,
		});
		if (!res.ok) return [];
		const data = (await res.json()) as { data?: Array<{ id?: string }> };
		if (!Array.isArray(data?.data)) return [];
		return data.data
			.map((m) => (typeof m?.id === "string" ? m.id.trim() : ""))
			.filter(Boolean)
			.map((id) => toChatModel(id));
	} catch {
		return [];
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener("abort", onAbort);
	}
}

export default async function (pi: ExtensionAPI) {
	const defaultHost = await resolveDefaultHost();

	const registrations = await Promise.all(
		PRESETS.map(async (preset) => {
			const cfg = readLayeredProviderConfig(preset.id);
			if (cfg.enabled === false) return null;

			const envBaseUrl = process.env[`${preset.envPrefix}_BASE_URL`]?.trim();
			const baseUrl = normalizeBaseUrl(
				envBaseUrl || cfg.baseUrl || `http://${defaultHost}:${preset.defaultPort}/v1`,
			);

			const envApiKey = process.env[`${preset.envPrefix}_API_KEY`]?.trim();
			const apiKey = envApiKey || resolveEnvValue(cfg.apiKey) || preset.defaultApiKey;

			const configuredModels = parseEnvModels(process.env[`${preset.envPrefix}_MODELS`]) ?? cfg.models;
			const staticModels = configuredModels ? configuredModels.map(toChatModel) : undefined;
			const initialModels = staticModels ?? (await fetchLiveModels(baseUrl, apiKey));
			return { preset, baseUrl, apiKey, staticModels, initialModels };
		}),
	);

	for (const entry of registrations) {
		if (!entry) continue;
		const { preset, baseUrl, apiKey, staticModels, initialModels } = entry;
		pi.registerProvider(preset.id, {
			name: preset.displayName,
			baseUrl,
			apiKey,
			api: "openai-completions",
			authHeader: true,
			models: initialModels,
			async refreshModels(context) {
				if (staticModels) return staticModels;
				return fetchLiveModels(baseUrl, apiKey, context.signal);
			},
		});
	}
}
