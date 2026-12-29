---
name: "@hihi-sh/pi-providers"
description: Zero-API-key local and official-CLI model providers for Pi (Antigravity CLI, Ollama, LM Studio).
version: "1.0.0"
updated: "2026.12.29"
---

# @hihi-sh/pi-providers

Zero-API-key local and official-CLI model providers for [Pi](https://pi.dev):

- **Antigravity CLI (`agy`)**: Uses the official `agy` binary directly via `spawn` and `stream-json`. It never reads `~/.gemini/` OAuth tokens, never calls upstream HTTP APIs directly, and never injects Pi system prompts or tool schemas into `agy`.
- **Ollama** and **LM Studio**: Auto-detects local or container-host OpenAI-compatible endpoints with optional user/project configuration under `localProviders` in `settings.json`.

## Install

```bash
pi install npm:@hihi-sh/pi-providers
```

## Usage

- Select `agy/<model>`, `ollama/<model>`, or `lmstudio/<model>` with `/model` or `--model`.
- `agy` commands:
  - `/agy` shows current mode, model, and linked conversation ID.
  - `/agy mode [plan|execute]` switches between read-only `plan` and `execute` modes.
  - `/agy clear` resets the backend `agy` conversation while keeping Pi session history.
- Delegation tools (`agy` and `agy_models`) are available for other Pi models to delegate substantial self-contained tasks to the official `agy` CLI.
- When `agy` is not installed on the host, the `agy` extension stays inactive.

## Configuration

Settings live under `~/.pi/agent/settings.json` (or `$PI_CODING_AGENT_DIR/settings.json`), with `.pi/settings.json` overrides:

```json
{
  "agy": {
    "mode": "plan",
    "timeoutSeconds": 300
  },
  "localProviders": {
    "ollama": { "enabled": true, "baseUrl": "http://127.0.0.1:11434/v1" },
    "lmstudio": { "enabled": true, "baseUrl": "http://127.0.0.1:1234/v1" }
  }
}
```

Part of [hihi.sh](https://hihi.sh).
