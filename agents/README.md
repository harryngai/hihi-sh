---
name: hihi-sh-agents
description: Overview, layout, and publishing workflow for shared hihi agent rules and skills.
version: "1.24.0"
updated: "2026.12.30"
---

# hihi-sh-agents

Shared rules, prompts, extensions, reference guides, and reusable skills for agents running inside `hihi` containers (Pi, Codex, Claude Code, Grok, Gemini) and on local hosts.

## Contents

- `AGENTS.md` — Authoritative shared rules.
- `ENVIRONMENT.md` — Workspace persistence, configuration layers and host-only commands.
- `prompts/` — Shared slash-command prompt templates (e.g. `spec.md`).
- `extensions/` — Pi extensions and standalone provider packages (`providers/`, `usage.ts`).
- `references/software.md` — Software implementation, verification, and release defaults.
- `references/writing.md` — Professional communication and factual writing defaults.
- `skills/` — Maintained skills (`*/SKILL.md`) and supporting assets.

## Use with `hihi`

`hihi` installs the defaults at `~/.local/share/hihi/agents`. It combines them with User and Project customisations and mounts the effective rules, environment guide, skills, prompts, references and extensions read-only under `/tmp/settings/pi`. Pi settings outside those mounts are writable and persist on the host. See [ENVIRONMENT.md](ENVIRONMENT.md).

## Locked runtime notice

`skills/hihi-slides/hihi-presenter/` is a hash-pinned release verified by `skills/hihi-slides/runtime.lock.json` and `skills/hihi-slides/sdk/check_runtime.py`. Do not modify its 15 locked files or the 8 byte-identical synced copies in `skills/hihi-slides/` outside a presenter release.
