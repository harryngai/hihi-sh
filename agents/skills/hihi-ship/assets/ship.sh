#!/usr/bin/env bash
# ---
# name: ship.sh
# description: Shell script ship.sh for hihi-ship.
# version: "1.0.0"
# updated: "2026.12.30"
# ---
# Adapt the project commands once, then run: ./ship.sh 'commit message'
# Only staged changes are committed. --check reports without mutation or network.
# Development checks are selected by change impact and completed before this run.
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(git rev-parse --show-toplevel)"
PROJECT_REL="$(git rev-parse --show-prefix)"
RELEASE_DIR="${ROOT}"
scratch=''
info() { printf '[ship] %s\n' "$*"; }
die() { printf '[ship] %s\n' "$*" >&2; exit 1; }

# Project commands. Keep these helpers or inline them when adapting the template.
# Set deploy_needed only when published artifact inputs differ from the last
# successful deployment. Include already pushed but undeployed work in that diff.
# A Git-only repository can replace plan_release with `plan_release() { :; }`.
deploy_needed=''
plan_release() { die 'Configure artifact inputs and the deployed baseline before using this template.'; }
preflight_release() { die 'Configure the project tools and target before using this template.'; }
prepare_release() { :; }
deploy_release() { (cd "${RELEASE_DIR}/${PROJECT_REL}" && npm run deploy); }
verify_release() { die 'Configure a live version or behavior check for this project.'; }

# Release driver.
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
upstream="$(git rev-parse --symbolic-full-name '@{upstream}' 2>/dev/null)" || upstream='' # --check also works before an upstream is configured.
staged=''
if ! git diff --cached --quiet; then staged=1; fi
if [[ -n "${check}" ]]; then
  info "branch: ${branch}; upstream: ${upstream:-not configured}"
  git diff --cached --stat
  info 'Only staged changes will be committed. Implementation checks are not rerun.'
  exit 0
fi
[[ -n "${upstream}" ]] || die 'Configure the intended upstream branch before shipping.'
[[ -z "${staged}" || -n "${message}" ]] || die 'Staged changes need a commit message.'
[[ -z "${message}" || -n "${staged}" ]] || die 'No staged changes. Stage the intended changes first.'
remote="$(git config --get "branch.${branch}.remote")"
target="$(git config --get "branch.${branch}.merge")"
plan_release
if [[ -n "${deploy_needed}" ]]; then preflight_release; fi
outgoing="$(git rev-list --count "${upstream}..HEAD")"
if [[ -n "${staged}" || "${outgoing}" != 0 ]]; then
  scanner="${SHIP_GITLEAKS:-gitleaks}"
  command -v "${scanner}" >/dev/null 2>&1 || die 'Install Gitleaks once, or set SHIP_GITLEAKS to an existing binary.'
  if [[ "${outgoing}" != 0 ]]; then
    info 'scan outgoing commits'
    "${scanner}" git . --log-opts="${upstream}..HEAD" --redact --no-banner --log-level warn
  fi
fi
if [[ -n "${staged}" ]]; then
  if [[ -n "${deploy_needed}" ]]; then prepare_release; fi
  git diff --cached --check
  info 'scan staged changes'
  git diff --cached --no-ext-diff --binary | "${scanner}" stdin --redact --no-banner --log-level warn
  git commit -m "${message}"
fi
commit="$(git rev-parse --short HEAD)"
if [[ "$(git rev-list --count "${upstream}..HEAD")" != 0 ]]; then
  info "push ${commit}"
  git push "${remote}" "HEAD:${target}"
fi
if [[ -z "${deploy_needed}" ]]; then
  info "published ${commit}; no deployment needed (${SECONDS}s)"
  exit 0
fi
cleanup() {
  local result=$?
  if [[ -n "${scratch}" ]]; then
    if git worktree remove --force "${scratch}/checkout" >/dev/null; then
      rmdir "${scratch}"
    else
      printf '[ship] Cleanup incomplete: %s\n' "${scratch}" >&2
    fi
  fi
  if [[ "${result}" != 0 ]]; then
    printf '[ship] Release stopped. Commit %s is preserved; fix the failed stage before retrying.\n' "${commit}" >&2
  fi
  return "${result}"
}
trap cleanup EXIT
if [[ -n "$(git status --porcelain)" ]]; then
  scratch="$(mktemp -d "${TMPDIR:-/tmp}/ship.XXXXXX")"
  git worktree add --detach "${scratch}/checkout" HEAD >/dev/null
  RELEASE_DIR="${scratch}/checkout"
  info 'build committed sources in a clean checkout; local edits stay in place'
fi
info "deploy ${commit}"
deploy_release
verify_release
info "released ${commit} (${SECONDS}s)"
