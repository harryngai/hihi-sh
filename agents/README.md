---
name: hihi-sh-agents
description: Overview, layout, and publishing workflow for shared hihi agent rules and skills.
version: "1.23.0"
updated: "2026.12.25"
---

# hihi-sh-agents

Shared rules, reference guides, and reusable skills for agents running inside `hihi` containers (Pi, Codex, Claude Code, Grok, Gemini) and on local hosts.

## Contents

- `AGENTS.md` — Authoritative shared rules.
- `ENVIRONMENT.md` — Workspace persistence, configuration layers and host-only commands.
- `references/software.md` — Software implementation, verification, and release defaults.
- `references/writing.md` — Professional communication and factual writing defaults.
- `skills/` — Maintained skills (`*/SKILL.md`) and supporting assets.

## Use with `hihi`

`hihi` installs the defaults at `~/.local/share/hihi/agents`. It combines them with User and Project customisations and mounts the effective rules, environment guide, skills, references and extensions read-only under `/tmp/settings/pi`. Pi settings outside those mounts are writable and persist on the host. See [ENVIRONMENT.md](ENVIRONMENT.md).

## Publish changes

From the root of the standalone agents repository, stage intended changes and run `./ship.sh 'commit message'` (or `./ship.sh --check` for an offline check). The bundled copy refuses to publish the enclosing hihi repository.

The script requires Gitleaks for publication. Set `SHIP_GITLEAKS` to its executable if it is not on `PATH`. It scans staged changes before committing, fast-forwards `main` to `origin/main`, and scans outgoing commits before pushing. Set `SHIP_EXPECTED_ORIGIN` to the reviewed standalone repository URL. Both fetch and push URLs must match.
