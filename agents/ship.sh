#!/usr/bin/env bash
# Publish shared rules and skills to origin/main: ./ship.sh 'commit message'
# Only staged changes are committed. --check reports without mutation or network.
# Development checks are selected by change impact and completed before this run.
set -euo pipefail
info() { printf '[ship] %s\n' "$*"; }
die() { printf '[ship] %s\n' "$*" >&2; exit 1; }
cd -P -- "$(dirname -- "$0")"
ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || die 'Run from the standalone agents repository.'
[[ "$(cd -P -- "$ROOT" && pwd -P)" == "$(pwd -P)" ]] || die 'The bundled release script cannot publish its enclosing repository.'

check='' message=''
for argument in "$@"; do
  case "${argument}" in
    --check) check=1 ;;
    -*) die "Unknown option: ${argument}" ;;
    *) [[ -z "${message}" ]] || die "Use one quoted commit message."
       message="${argument}" ;;
  esac
done
cd "${ROOT}"
branch="$(git symbolic-ref --quiet --short HEAD)" || die 'Release from a branch, not a detached HEAD.'
upstream="$(git rev-parse --symbolic-full-name '@{upstream}' 2>/dev/null)" || upstream=''
staged=''
if ! git diff --cached --quiet; then staged=1; fi

scanner="${SHIP_GITLEAKS:-gitleaks}"
require_scanner() {
  command -v "${scanner}" >/dev/null 2>&1 \
    || die "Install Gitleaks or set SHIP_GITLEAKS to an existing binary."
}

if [[ -n "${check}" ]]; then
  info "branch: ${branch}; upstream: ${upstream:-not configured}"
  git diff --cached --stat
  if [[ -n "${staged}" ]]; then
    require_scanner
    info 'scan staged changes (offline)'
    git diff --cached --no-ext-diff --binary | "${scanner}" stdin --redact --no-banner --log-level warn
  fi
  info 'Only staged changes will be committed. Implementation checks are not rerun.'
  exit 0
fi

[[ -n "${upstream}" ]] || die 'Configure the intended upstream branch before shipping.'
[[ "${branch}" == main ]] || die 'Publish this repository from main.'
[[ -n "${SHIP_EXPECTED_ORIGIN:-}" ]] || die 'Set SHIP_EXPECTED_ORIGIN to the reviewed agents repository URL before publishing.'
[[ "$(git remote get-url origin)" == "$SHIP_EXPECTED_ORIGIN" && "$(git remote get-url --push origin)" == "$SHIP_EXPECTED_ORIGIN" ]] \
  || die 'Both fetch and push origin must match the configured standalone agents repository.'
[[ -z "${staged}" || -n "${message}" ]] || die 'Staged changes need a commit message.'
[[ -z "${message}" || -n "${staged}" ]] || die 'No staged changes. Stage the intended changes first.'
[[ "$(git config --get "branch.${branch}.remote")" == origin &&
   "$(git config --get "branch.${branch}.merge")" == refs/heads/main ]] \
  || die 'main must track origin/main.'

require_scanner
if [[ -n "${staged}" ]]; then
  git diff --cached --check
  info 'scan staged changes'
  git diff --cached --no-ext-diff --binary | "${scanner}" stdin --redact --no-banner --log-level warn
  git commit -m "${message}"
fi

info 'synchronize origin/main'
if ! git fetch origin refs/heads/main:refs/remotes/origin/main; then
  die 'Fetch failed. Local commits and edits are preserved. Fix connectivity, then retry ./ship.sh without a message.'
fi
if ! git merge --ff-only --no-overwrite-ignore origin/main; then
  die 'Fast-forward stopped to preserve local work. Resolve the overlap, then retry ./ship.sh without a message.'
fi
if [[ "$(git rev-list --count origin/main..HEAD)" == 0 ]]; then
  info 'already published; no push needed'
  exit 0
fi
info 'scan outgoing commits'
"${scanner}" git . --log-opts='origin/main..HEAD' --redact --no-banner --log-level warn
commit="$(git rev-parse --short HEAD)"
if ! git push origin HEAD:refs/heads/main; then
  die "Push failed. Commit ${commit} is preserved. Retry ./ship.sh without a message after fixing remote access or branch protection."
fi
info "published ${commit} (${SECONDS}s)"
