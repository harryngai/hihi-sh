---
name: software-guidance
description: Task-specific defaults for software implementation, verification, and release workflows.
version: "1.23.0"
updated: "2026.12.25"
---

# Software guidance

Apply only sections relevant to software work under [AGENTS.md](../AGENTS.md).

## Work stages

- **Development:** read applicable instructions → compose (tight, performance-driven, security-oriented) → run relevant tests → deliver.
- **Shipping:** read applicable instructions → Git operations → deploy affected products → report completion.

Complete validation during development and reuse it for shipping; a ship request does not reopen feature review or testing. If a release step fails, resume from that step.

## Repository and implementation

- Check git status before editing; preserve local work and never stage/commit everything blindly.
- Reuse existing entry points and dependencies; use flags for variations and subcommands for distinct operations.
- Keep configuration and URLs at one authoritative source; use idempotent setup/apply operations.
- Match project naming, formatters, and linters; avoid vague catchalls (`utils`, `helpers`, `manager`) and unrelated renames.

## Compose-time standards

Enforce tightness, performance, and security while writing code rather than relying on testing to catch design flaws:

- **Tight:** Keep modules and functions concise, single-purpose, and free of dead code, speculative abstractions, and duplicated logic. Judge tightness by low complexity and signal-to-noise ratio rather than raw line count; extract a helper only when its simplification outweighs signature and call-site overhead (deep modules over shallow wrappers).
- **Simplification patterns:** Parse and narrow input domains once at entry points to eliminate scattered inner checks; replace repetitive `if/else` chains with lookup tables (`K -> V`) and flatten nesting with guard clauses; prefer pure transforms, idempotent operations, uniform empty/identity handling, acyclic (DAG) dependencies, and explicit state invariants.
- **Performance-driven:** Avoid unnecessary I/O, extra subprocesses, blocking hot paths, N+1 loops, and unbounded allocations in the initial implementation; prefer built-in primitives and single-pass work where clear.
- **Security-oriented:** Validate untrusted input at entry points, fail closed on missing auth or invalid state, pass structured argument lists instead of shell strings, and maintain least privilege across data and execution paths.

## Change impact and checks

| Impact | Starting check | Broaden when |
|---|---|---|
| Content/presentation only | Read diff or preview affected view | Links, calculations, config, or user flows change |
| Local, reversible behavior | Reproduce issue or run relevant test | Shared interfaces or other callers are affected |
| Install, dependencies, state, lifecycle | Exercise changed operation in target runtime | Failure risks state loss or broken recovery |
| Access control, payments, destructive/migrations | Test boundary, failure, and recovery paths | Impact extends beyond initial boundary |

Regression tests should verify defect vs. correct behavior, not implementation wording. Prioritize compose-time reasoning over throwaway test scaffolding, and run full smoke/integration suites once for final verification rather than after each minor edit. Report unavailable runtime evidence (e.g. live auth, real TTY rendering, or production).

## Accounts, UI, and performance

- **Accounts:** Define roles, ownership, and credentials before building; make initialization idempotent; never log secrets; version-check approval updates.
- **UI/exposure:** Preview affected layouts/sizes; test public/protected paths and share previews separately.
- **Performance:** Compare before/after measurements on the affected metric (size, startup, memory, CPU).

## Releases and migrations

- Use the project's existing release command after reviewing publication scope; deploy only affected products based on actual inputs.
- Prepare code and DB migration rollbacks separately for risky changes.
- Coordinate bindings, routes, and outbound previews during migrations; verify replacements before retiring old routes.
