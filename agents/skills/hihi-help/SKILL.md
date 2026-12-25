---
name: hihi-help
description: Explain how to use hihi-sh-agents, list or select its skills, and describe documented settings, task guidance, and host integration. Use for help with this shared agents collection, not as a general hihi manual.
metadata:
  version: "1.23.0"
  updated: "2026.12.25"
---

# hihi-help

Answer usage and configuration questions from maintained sources in this collection without running production workflows.

## Sources

1. Locate the shared agents root at `../..` from this `SKILL.md` (or via the host's documented binding).
2. Read only relevant sections of `../../README.md`, `../../AGENTS.md`, and `../../ENVIRONMENT.md`.
3. For the skill catalog, read `name` and `description` frontmatter from sibling `*/SKILL.md` files (and any declared project skills). Do not load full skill bodies unless detailed usage is requested.
4. Inspect only non-secret configuration values when asked; never dump credentials or full env.

## Output

- Match the request: short overview for getting started, compact table for skill catalogs, exact paths/scopes for settings, or delegate to `../hihi-agents-check/SKILL.md` for loading diagnostics.
- Distinguish skills on disk from skills advertised in the session.
