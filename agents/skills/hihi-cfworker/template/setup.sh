#!/bin/bash
# ---
# name: setup.sh
# description: Shell script setup.sh for hihi-cfworker.
# version: "1.0.0"
# updated: "2026.12.30"
# ---
set -euo pipefail

if [ "${1:-}" != --provision ] || [ "$#" -ne 1 ]; then
  printf 'Usage: ./setup.sh --provision\nInstalls local dependencies if needed and creates or reuses the configured Cloudflare KV namespaces.\n'
  [ "$#" -eq 0 ] || exit 2
  exit 0
fi
[ -f wrangler.jsonc ] || { printf 'Run setup.sh from the Worker project root.\n' >&2; exit 1; }
[ -x node_modules/.bin/wrangler ] || npm install

# Use the account's structured namespace listing as the authority. If create
# succeeded but updating the config failed, the next run reuses the namespace.
lookup_namespace() {
  local listing
  listing="$(npx --no-install wrangler kv namespace list)" || return 1
  node -e '
    let rows;
    try { rows = JSON.parse(require("fs").readFileSync(0, "utf8")); }
    catch { process.exit(2); }
    if (!Array.isArray(rows)) process.exit(2);
    const matches = rows.filter(row => row.title === process.argv[1]);
    if (matches.length > 1 || matches.some(row => !/^[a-f0-9]{32}$/.test(row.id))) process.exit(2);
    if (matches.length) console.log(matches[0].id);
  ' "$1" <<< "$listing"
}

patch_namespace() {
  local binding="$1" field="$2" name="$3" placeholder="$4" id tmp
  grep -Fq "\"$placeholder\"" wrangler.jsonc || return 0
  id="$(lookup_namespace "$name")" || { printf 'Cannot determine existing namespace %s\n' "$name" >&2; return 1; }
  if [ -z "$id" ]; then
    npx --no-install wrangler kv namespace create "$name" --no-update-config >&2
    id="$(lookup_namespace "$name")" || return 1
  fi
  [[ "$id" =~ ^[a-f0-9]{32}$ ]] || { printf 'Namespace %s not visible yet. Recheck the account before retrying.\n' "$name" >&2; return 1; }
  tmp="$(mktemp ./wrangler.jsonc.XXXXXX)"
  if ! sed "s/\"$placeholder\"/\"$id\"/" wrangler.jsonc > "$tmp" || ! mv -- "$tmp" wrangler.jsonc; then
    rm -f -- "$tmp"
    return 1
  fi
  printf 'Configured %s.%s\n' "$binding" "$field"
}

# Names are deliberately explicit and identical for listing and creation.
name="$(node -e '
  const ts = require("typescript");
  const result = ts.parseConfigFileTextToJson("wrangler.jsonc", require("fs").readFileSync("wrangler.jsonc", "utf8"));
  const name = result.config?.name;
  if (result.error || typeof name !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)) process.exit(2);
  console.log(name);
')" || { printf 'Set a valid Worker name in wrangler.jsonc.\n' >&2; exit 1; }
patch_namespace MY_APP_KV id "$name-MY_APP_KV" __MY_APP_KV_ID__
patch_namespace MY_APP_KV preview_id "$name-MY_APP_KV-preview" __MY_APP_KV_PREVIEW_ID__
printf 'Provisioning complete. Run npm run typecheck or npm run dev locally.\n'
