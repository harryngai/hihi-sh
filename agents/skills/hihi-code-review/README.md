# hihi-code-review

Documentation of the review logic used by the `hihi-code-review` skill. This skill is self-contained and does not depend on external reference files; the authoritative workflow and output format live in [`SKILL.md`](SKILL.md).

## Core philosophy

`hihi-code-review` treats code quality as a **structural property** verified at compose or review time, rather than something deferred to tests. Instead of relying on scattered runtime checks or subjective style preferences, it looks for structural guarantees that eliminate entire classes of bugs, bloat, and security flaws.

## 1. Measure before judging

Every review starts with objective ground truth:

- **Exact line counts (`wc -l`)** rather than estimates, so file size and complexity comparisons are factual.
- **Lightest applicable syntax/static check** (`bash -n`, `node --check`, `tsc --noEmit`, `python3 -m py_compile`) to catch broken syntax or type errors before spending effort on design review.

## 2. The three audit axes

### Tightness (structural simplification)

Tightness is judged by **signal-to-noise ratio and branching complexity**, not raw line count. The review applies seven mathematical and engineering principles:

1. **Domain restriction (Parse, don't validate):** Validate and narrow untrusted input once at entry points into valid types or constrained states. This removes scattered `if null` / defensive checks inside core logic and gives fail-closed safety by construction.
2. **Lookup tables (`K -> V`) over branch chains:** Replace repetitive `if/else` chains with finite key-value mappings (objects, dictionaries, maps, or single `case` lookups) to reduce branching complexity to constant time and make additions declarative.
3. **Boolean algebra and guard clauses:** Apply condition inversion (De Morgan's laws) and early returns to flatten deep nesting (`if { if { ... } }`), lowering cyclomatic complexity and cognitive load.
4. **Idempotence and referential transparency:** Prefer pure transforms and idempotent state operations (`f(f(x)) = f(x)`), eliminating "already executed" flags and fragile rollback/retry patches.
5. **Uniform empty and identity handling (Monoids):** Use clear identity values (empty arrays, empty objects, default configs) so zero, one, and many elements follow one code path without special-case branches for empty sets or first elements.
6. **Minimum description length (MDL) and deep modules:** Extract a helper only when the conceptual simplification outweighs the combined cost of its signature, call site, and body. Never recommend shallow single-use wrappers that add indirection, and distinguish necessary security/validation guards from bloat.
7. **Acyclic dependencies (DAG) and invariants:** Keep module dependencies and data flow acyclic, and maintain explicit loop and state-machine invariants instead of patching boundary bugs ad hoc.

### Performance

Performance checks target structural waste on the hot path and system boundary:

- Unnecessary subprocesses where language or shell built-ins suffice
- Redundant I/O and N+1 loops
- Blocking operations on hot paths
- Unbounded memory or buffer allocations

### Security

Security checks verify trust boundaries and defaults:

- Unvalidated entry-point inputs
- `eval` or shell string interpolation instead of structured argument lists
- Fail-open authentication or configuration defaults
- Unsafe temporary file paths
- Over-broad privileges and exposed secrets

## 3. Status classification and reporting

Results are summarized in a per-file table so reviewers can scan risk and refactoring priority at a glance:

| Status | Meaning |
|---|---|
| `Tight` | Clean, minimal, and safe; no structural or security issues |
| `Minor` | Small cleanup or minor performance note |
| `Refactor` | Bloated, duplicated, or unnecessarily complex |
| `Risk` | Security vulnerability or correctness bug |

Actionable **Findings** (with line numbers) are listed after the table only when fixes remain; otherwise the review closes with a single-line verdict.
