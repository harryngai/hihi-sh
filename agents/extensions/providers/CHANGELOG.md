---
name: "@hihi-sh/pi-providers changelog"
description: User-facing changes to @hihi-sh/pi-providers.
version: "1.0.0"
updated: "2026.12.29"
---

# Changelog

## 1.0.0 - 2026.12.29

- Package the official Antigravity CLI (`agy`) provider/delegation tools and local Ollama/LM Studio providers as a standalone Pi package (`@hihi-sh/pi-providers`).
- Decouple from `hihi` usage logging by reporting delegation tool token usage through Pi's native `pi.appendUsage()`.
