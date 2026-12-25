---
name: hihi-code-review
description: Review code for tightness, performance, and security, and produce a structured per-file summary table (lines, status, usage/notes, and syntax/check results). Use for code reviews, refactoring audits, or compose-time quality checks.
metadata:
  version: "1.23.0"
  updated: "2026.12.25"
---

# Code review

Self-contained audit prioritizing tightness, performance, and security before relying on tests. Apply any host or project-specific standards when present.

## Workflow

1. **Inventory and measure:** Count exact lines (`wc -l`) for all target files and run the lightest applicable syntax or static check (e.g. `bash -n`, `node --check`, `tsc --noEmit`, `python3 -m py_compile`). Never estimate line counts or check results.
2. **Audit each file across three axes:**
   - **Tightness:** Flag dead code, unused variables/imports, duplicated logic, and speculative abstractions. Look for inner defensive checks that belong at entry parsing (`Parse, don't validate`), repetitive `if/else` chains replaceable by lookup tables (`K -> V`), deep nesting flattenable with guard clauses, non-idempotent state ops, special-case empty or first-element branches replaceable by uniform identity handling, cyclic dependencies (prefer acyclic DAG flows), and missing loop or state-machine invariants. Judge by signal-to-noise ratio and branching complexity, not raw line count; never recommend shallow single-use wrappers whose overhead outweighs simplification, and distinguish necessary security/validation guards from bloat.
   - **Performance:** Flag unnecessary subprocesses where built-ins suffice, redundant I/O, N+1 loops, blocking hot paths, and unbounded allocations.
   - **Security:** Flag unvalidated entry-point inputs, `eval` or shell string interpolation (prefer structured argument lists), fail-open auth/config defaults, unsafe temp paths, over-broad privileges, and exposed secrets.
3. **Report concisely:** Lead with total files, total lines, and syntax/check pass count, then present the per-file summary table.

## Output table

Include one row per reviewed file (sorted by line count descending or logical grouping):

| File | Lines | Status | Usage / Notes |
|---|---|---|---|
| `/path/to/file` | `120` | `Tight` | Concise role, key helpers, perf/security highlights |

- **Status values:** `Tight` (clean, minimal, safe), `Minor` (small cleanup/perf note), `Refactor` (bloated or duplicated), `Risk` (security or correctness issue). Localize labels when chatting in another language (e.g. `已精簡`, `可再精簡`, `需重構`, `有風險`).
- **Usage / Notes:** State the file's primary responsibility, notable extracted helpers, and any concrete performance or security observations (with line numbers for issues).
- Add a brief **Findings** list after the table only when actionable fixes remain; otherwise close with a one-line overall verdict.
