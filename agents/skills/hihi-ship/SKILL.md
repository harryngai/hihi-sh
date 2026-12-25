---
name: hihi-ship
description: Publish staged changes through the project's release script, deploying only affected products. Set up or simplify that script using the project's actual build and hosting commands.
metadata:
  version: "1.23.0"
  updated: "2026.12.25"
---

# Ship

Follow [Work stages](../../references/software.md#work-stages): shipping runs Git and deployment steps using already-completed development validation.

## Routine release

1. Review staged publication scope and privacy if not already checked.
2. Run the project's release script with a commit message (e.g. `./ship.sh 'message'`). Do not repeat its steps manually.
3. Report commit, destination, version (if applicable), and any verification limits. If a step fails, resume from that step after fixing.

## Set up once (only when requested)

- Adapt [assets/ship.sh](assets/ship.sh) to the project's actual build, deploy, branch policy (direct push vs. PR), and one live identity/health check.
- Keep the script self-contained; commit only the index, scan staged and outgoing commits with Gitleaks (`SHIP_GITLEAKS` if custom), and deploy only affected products.
- Git-only changes do not bump runtime versions or trigger product deploys.
- Validate release script changes in an isolated repo/simulated remote before using on `main`.
