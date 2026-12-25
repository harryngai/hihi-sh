---
name: hihi-agents-check
description: Report what this session loaded from the hihi agents folder. Use when the user asks whether their hihi agents folder, instructions, or skills are working.
metadata:
  version: "1.23.0"
  updated: "2026.12.25"
---

# Check the hihi agents folder

In a `hihi` container, inspect the effective agent directory. For Pi, use `$PI_CODING_AGENT_DIR` (normally `/tmp/settings/pi`). Do not assume the host source directories are mounted.

1. Check `AGENTS.md` (report filename and first heading; reuse content already in context).
2. List `skills/*/SKILL.md` on disk and compare with skills advertised in the session.
3. Report the active agent and relevant binding env var (e.g. `PI_CODING_AGENT_DIR`) without dumping secrets.
4. Distinguish files on disk from what the host actually exposed to this session.
