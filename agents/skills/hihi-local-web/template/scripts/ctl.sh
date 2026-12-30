#!/usr/bin/env bash
# ---
# name: ctl.sh
# description: Generic clean-env controller for local-first web apps (Mode A shared, Mode B dedicated, Mode C quick tunnel).
# version: 1.0.0
# updated: 2026.12.30
# upstream: hihi-local-web/template/scripts/ctl.sh
# ---
set -euo pipefail
umask 077

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd -P)
APP_ROOT="${APP_ROOT:-$(cd "$SCRIPT_DIR/.." && pwd -P)}"
APP_NAME="${APP_NAME:-local-web}"
APP_ENTRY="${APP_ENTRY:-$APP_ROOT/src/server.mjs}"
APP_HOST="${APP_HOST:-127.0.0.1}"
APP_PORT="${APP_PORT:-8790}"
APP_ENTRY_PATH="${APP_ENTRY_PATH:-/v1}"
APP_PAIR_PATH="${APP_PAIR_PATH:-/v1/pair}"
APP_STATE_DIR="${APP_STATE_DIR:-$APP_ROOT/.state}"
APP_CONFIG_FILE="${APP_CONFIG_FILE:-$APP_STATE_DIR/config.env}"
APP_CF_URL="${APP_CF_URL:-}"
APP_SHARED_TUNNEL="${APP_SHARED_TUNNEL:-}"
APP_CF_TOKEN_FILE="${APP_CF_TOKEN_FILE:-}"
APP_CF_TOKEN="${APP_CF_TOKEN:-}"
TUNNEL_MODE="${TUNNEL_MODE:-none}"
PAIR_SCRIPT="${PAIR_SCRIPT:-$SCRIPT_DIR/pair.mjs}"
CF_SETUP_SCRIPT="${CF_SETUP_SCRIPT:-$SCRIPT_DIR/cf-setup.mjs}"

PID_FILE="$APP_STATE_DIR/server.pid"
LOG_FILE="$APP_STATE_DIR/server.log"
CF_PID_FILE="$APP_STATE_DIR/cf.pid"
CF_LOG_FILE="$APP_STATE_DIR/cf.log"
CF_URL_FILE="$APP_STATE_DIR/cf.url"
CF_MODE_FILE="$APP_STATE_DIR/cf.mode"

if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
    C_RESET=$'\033[0m'
    C_BOLD=$'\033[1m'
    C_ACCENT=$'\033[1;35m'
    C_BLUE=$'\033[1;34m'
    C_GREEN=$'\033[1;32m'
    C_CYAN=$'\033[1;36m'
    C_YELLOW=$'\033[1;33m'
    C_DIM=$'\033[2m'
else
    C_RESET='' C_BOLD='' C_ACCENT='' C_BLUE='' C_GREEN='' C_CYAN='' C_YELLOW='' C_DIM=''
fi

if [ -t 2 ] && [ -z "${NO_COLOR:-}" ]; then
    CE_RED=$'\033[1;31m'
    CE_RESET=$'\033[0m'
else
    CE_RED='' CE_RESET=''
fi

say() { printf '%s[%s]%s %s\n' "$C_ACCENT" "$APP_NAME" "$C_RESET" "$1"; }
ok()  { printf '%s[%s]%s %s✓%s %s\n' "$C_ACCENT" "$APP_NAME" "$C_RESET" "$C_GREEN" "$C_RESET" "$1"; }
die() { printf '%s[%s] ERROR:%s %s\n' "$CE_RED" "$APP_NAME" "$CE_RESET" "$1" >&2; exit 1; }

load_config() {
    [ -n "$APP_CONFIG_FILE" ] && [ -f "$APP_CONFIG_FILE" ] || return 0
    local line key val
    while IFS= read -r line || [ -n "$line" ]; do
        line="${line%$'\r'}"
        case "$line" in
            ''|'#'*) continue ;;
            *=*) ;;
            *) continue ;;
        esac
        key="${line%%=*}"
        val="${line#*=}"
        key=$(printf '%s' "$key" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
        val=$(printf '%s' "$val" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
        case "$val" in
            \"*\") val="${val#\"}"; val="${val%\"}" ;;
            \'*\') val="${val#\'}"; val="${val%\'}" ;;
        esac
        case "$key" in
            APP_PORT) APP_PORT="$val" ;;
            APP_STATE_DIR) APP_STATE_DIR="$val" ;;
            APP_CF_URL) [ -n "$APP_CF_URL" ] || APP_CF_URL="$val" ;;
            APP_SHARED_TUNNEL) [ -n "$APP_SHARED_TUNNEL" ] || APP_SHARED_TUNNEL="$val" ;;
            APP_CF_TOKEN_FILE) [ -n "$APP_CF_TOKEN_FILE" ] || APP_CF_TOKEN_FILE="$val" ;;
            APP_CF_TOKEN) [ -n "$APP_CF_TOKEN" ] || APP_CF_TOKEN="$val" ;;
            TUNNEL_MODE|APP_TUNNEL_MODE) TUNNEL_MODE="$val" ;;
        esac
    done < "$APP_CONFIG_FILE"
    PID_FILE="$APP_STATE_DIR/server.pid"
    LOG_FILE="$APP_STATE_DIR/server.log"
    CF_PID_FILE="$APP_STATE_DIR/cf.pid"
    CF_LOG_FILE="$APP_STATE_DIR/cf.log"
    CF_URL_FILE="$APP_STATE_DIR/cf.url"
    CF_MODE_FILE="$APP_STATE_DIR/cf.mode"
}

owned_pid() {
    local pid="$1" match="$2" cmd
    case "$pid" in ''|*[!0-9]*) return 1 ;; esac
    kill -0 "$pid" 2>/dev/null || return 1
    if [ -r "/proc/$pid/cmdline" ]; then
        cmd=$(tr '\000' ' ' < "/proc/$pid/cmdline")
    else
        cmd=$(ps -p "$pid" -o command= 2>/dev/null) || return 1
    fi
    case "$cmd" in *"$match"*) return 0 ;; *) return 1 ;; esac
}

http_get() {
    if command -v curl >/dev/null 2>&1; then
        curl -q --noproxy '*' -fsS --max-time 2 "$1" 2>/dev/null
    else
        node -e "fetch(process.argv[1],{signal:AbortSignal.timeout(2000)}).then(r=>r.ok?r.text():Promise.reject()).then(t=>process.stdout.write(t)).catch(()=>process.exit(1))" "$1" 2>/dev/null
    fi
}

http_post() {
    if command -v curl >/dev/null 2>&1; then
        curl -q --noproxy '*' -fsS --max-time 2 -X POST "$1" 2>/dev/null
    else
        node -e "fetch(process.argv[1],{method:'POST',signal:AbortSignal.timeout(2000)}).then(r=>r.ok?r.text():Promise.reject()).then(t=>process.stdout.write(t)).catch(()=>process.exit(1))" "$1" 2>/dev/null
    fi
}

json_get() {
    node -e 'try{const o=JSON.parse(process.argv[1]);const v=o[process.argv[2]];if(v!==undefined&&v!==null)console.log(typeof v==="boolean"?(v?"1":"0"):String(v))}catch{}' "$1" "$2"
}

ensure_dirs() {
    mkdir -p "$APP_STATE_DIR"
    chmod 700 "$APP_STATE_DIR" 2>/dev/null || true
}

health_pid() {
    local reply pid
    reply=$(http_get "http://$APP_HOST:$APP_PORT/_local/health") || return 1
    pid=$(json_get "$reply" pid)
    owned_pid "$pid" "$APP_ENTRY" || return 1
    printf '%s\n' "$pid"
}

server_running() {
    local pid reply reported
    if [ -s "$PID_FILE" ]; then
        pid=$(<"$PID_FILE")
        if owned_pid "$pid" "$APP_ENTRY"; then
            reply=$(http_get "http://$APP_HOST:$APP_PORT/_local/health") || return 1
            reported=$(json_get "$reply" pid)
            [ "$reported" = "$pid" ] && return 0
        fi
    fi
    # Recover if pidfile was removed/synced away while our owned server is still listening.
    pid=$(health_pid) || return 1
    ensure_dirs
    printf '%s\n' "$pid" > "$PID_FILE"
    return 0
}

tunnel_running() {
    [ -s "$CF_PID_FILE" ] && owned_pid "$(<"$CF_PID_FILE")" "cloudflared tunnel --no-autoupdate"
}

active_tunnel_url() {
    if [ -s "$CF_URL_FILE" ]; then
        cat "$CF_URL_FILE"
        return 0
    fi
    if [ "$TUNNEL_MODE" != "quick" ] && [ -n "$APP_CF_URL" ]; then
        printf '%s\n' "${APP_CF_URL%/}"
        return 0
    fi
    if [ -f "$CF_LOG_FILE" ]; then
        local found=""
        found=$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$CF_LOG_FILE" 2>/dev/null | tail -n 1 || true)
        if [ -n "$found" ]; then
            printf '%s\n' "$found" > "$CF_URL_FILE"
            printf '%s\n' "$found"
            return 0
        fi
    fi
    return 1
}

start_server() {
    command -v node >/dev/null 2>&1 || die "node is required"
    ensure_dirs
    if server_running; then
        ok "server already running at ${C_CYAN}http://${APP_HOST}:${APP_PORT}${APP_ENTRY_PATH}${C_RESET}"
        return 0
    fi
    # Scrub host environment so tunnel/API credentials never enter the web server.
    nohup env -i PATH="$PATH" HOME="$HOME" \
        APP_NAME="$APP_NAME" APP_HOST="$APP_HOST" APP_PORT="$APP_PORT" \
        APP_STATE_DIR="$APP_STATE_DIR" APP_CF_URL="$APP_CF_URL" \
        APP_ENTRY_PATH="$APP_ENTRY_PATH" APP_PAIR_PATH="$APP_PAIR_PATH" \
        node "$APP_ENTRY" >> "$LOG_FILE" 2>&1 < /dev/null &
    local child=$!
    printf '%s\n' "$child" > "$PID_FILE"
    local i=0
    while [ "$i" -lt 40 ]; do
        if server_running; then
            ok "server started at ${C_CYAN}http://${APP_HOST}:${APP_PORT}${APP_ENTRY_PATH}${C_RESET} ${C_DIM}(pid ${child})${C_RESET}"
            return 0
        fi
        sleep 0.1
        i=$((i + 1))
    done
    if owned_pid "$child" "$APP_ENTRY"; then kill "$child" 2>/dev/null || true; fi
    rm -f "$PID_FILE"
    die "failed to start server (check $LOG_FILE)"
}

stop_server() {
    local pid=""
    if [ -s "$PID_FILE" ]; then
        pid=$(<"$PID_FILE")
    fi
    if ! owned_pid "${pid:-}" "$APP_ENTRY"; then
        pid=$(health_pid || true)
    fi
    if [ -n "$pid" ] && owned_pid "$pid" "$APP_ENTRY"; then
        kill "$pid" 2>/dev/null || true
        local i=0
        while [ "$i" -lt 20 ] && owned_pid "$pid" "$APP_ENTRY"; do
            sleep 0.1
            i=$((i + 1))
        done
        if owned_pid "$pid" "$APP_ENTRY"; then kill -9 "$pid" 2>/dev/null || true; fi
        ok "server stopped (pid $pid)"
    else
        say "server not running"
    fi
    rm -f "$PID_FILE"
}

tunnel_on() {
    local mode="${1:-$TUNNEL_MODE}"
    if [ "$mode" = "shared" ] || [ "$mode" = "none" ]; then
        return 0
    fi
    command -v cloudflared >/dev/null 2>&1 || die "cloudflared is not installed"
    ensure_dirs
    if tunnel_running; then
        local cur=""
        cur=$(active_tunnel_url || true)
        ok "tunnel already running${cur:+ ($cur)}"
        return 0
    fi
    rm -f "$CF_URL_FILE" "$CF_LOG_FILE" "$CF_MODE_FILE"
    if [ "$mode" = "dedicated" ]; then
        if [ -n "$APP_CF_TOKEN_FILE" ]; then
            [ -s "$APP_CF_TOKEN_FILE" ] || die "tunnel token file missing: $APP_CF_TOKEN_FILE"
            nohup cloudflared tunnel --no-autoupdate run --token-file "$APP_CF_TOKEN_FILE" > "$CF_LOG_FILE" 2>&1 < /dev/null &
        elif [ -n "$APP_CF_TOKEN" ]; then
            TUNNEL_TOKEN="$APP_CF_TOKEN" nohup cloudflared tunnel --no-autoupdate run > "$CF_LOG_FILE" 2>&1 < /dev/null &
        else
            die "dedicated mode requires APP_CF_TOKEN_FILE or APP_CF_TOKEN"
        fi
        local cf_child=$!
        printf '%s\n' "$cf_child" > "$CF_PID_FILE"
        printf '%s\n' "dedicated" > "$CF_MODE_FILE"
        if [ -n "$APP_CF_URL" ]; then printf '%s\n' "${APP_CF_URL%/}" > "$CF_URL_FILE"; fi
        sleep 0.5
        if ! kill -0 "$cf_child" 2>/dev/null; then
            rm -f "$CF_PID_FILE" "$CF_MODE_FILE"
            die "dedicated tunnel exited (check $CF_LOG_FILE)"
        fi
        ok "dedicated tunnel running${APP_CF_URL:+ (${APP_CF_URL%/})}"
    elif [ "$mode" = "quick" ]; then
        nohup cloudflared tunnel --no-autoupdate --url "http://$APP_HOST:$APP_PORT" > "$CF_LOG_FILE" 2>&1 < /dev/null &
        local cf_child=$!
        printf '%s\n' "$cf_child" > "$CF_PID_FILE"
        printf '%s\n' "quick" > "$CF_MODE_FILE"
        local i=0 url=""
        while [ "$i" -lt 60 ]; do
            if ! kill -0 "$cf_child" 2>/dev/null; then
                rm -f "$CF_PID_FILE" "$CF_MODE_FILE"
                die "quick tunnel exited (check $CF_LOG_FILE)"
            fi
            url=$(active_tunnel_url || true)
            [ -n "$url" ] && break
            sleep 0.25
            i=$((i + 1))
        done
        [ -n "$url" ] || { tunnel_off; die "timed out waiting for trycloudflare.com URL"; }
        ok "quick tunnel running (${C_CYAN}${url}${C_RESET})"
    else
        die "unknown TUNNEL_MODE: $mode"
    fi
}

tunnel_off() {
    # Mode A (shared) host tunnel is owned by OS infrastructure, never stopped here.
    if [ "$TUNNEL_MODE" = "shared" ] && [ ! -f "$CF_PID_FILE" ]; then
        return 0
    fi
    if [ ! -f "$CF_PID_FILE" ]; then
        return 0
    fi
    local pid
    pid=$(<"$CF_PID_FILE")
    if owned_pid "$pid" "cloudflared tunnel --no-autoupdate"; then
        kill "$pid" 2>/dev/null || true
        ok "tunnel stopped"
    fi
    rm -f "$CF_PID_FILE" "$CF_URL_FILE" "$CF_MODE_FILE"
}

cmd_start() {
    local mode="$TUNNEL_MODE"
    while [ "$#" -gt 0 ]; do
        case "$1" in
            --no-tunnel) mode="none" ;;
            --quick) mode="quick" ;;
            *) die "unknown option: $1" ;;
        esac
        shift
    done
    start_server
    case "$mode" in
        shared)
            say "tunnel mode=shared (managed externally by host cloudflared)"
            ;;
        dedicated|quick)
            tunnel_on "$mode"
            ;;
        none)
            ;;
        *) die "unknown tunnel mode: $mode" ;;
    esac
}

cmd_status() {
    printf '\n%s%s■ %s%s %s· status%s\n' "$C_BOLD" "$C_ACCENT" "$APP_NAME" "$C_RESET" "$C_DIM" "$C_RESET"
    printf '%s──────────────────────────────────────────%s\n' "$C_DIM" "$C_RESET"
    if server_running; then
        printf '  %s%-8s%s %srunning%s %s(http://%s:%s%s)%s\n' "$C_BLUE" "server" "$C_RESET" "$C_GREEN" "$C_RESET" "$C_CYAN" "$APP_HOST" "$APP_PORT" "$APP_ENTRY_PATH" "$C_RESET"
    else
        printf '  %s%-8s%s %sstopped%s\n' "$C_BLUE" "server" "$C_RESET" "$C_YELLOW" "$C_RESET"
    fi
    if [ "$TUNNEL_MODE" = "shared" ] && [ ! -f "$CF_PID_FILE" ]; then
        printf '  %s%-8s%s %sshared%s %s(external host daemon)%s%s\n' "$C_BLUE" "tunnel" "$C_RESET" "$C_GREEN" "$C_RESET" "$C_DIM" "$C_RESET" "${APP_CF_URL:+ · ${C_CYAN}${APP_CF_URL}${C_RESET}}"
    elif tunnel_running; then
        local url=""
        url=$(active_tunnel_url || true)
        printf '  %s%-8s%s %srunning%s%s\n' "$C_BLUE" "tunnel" "$C_RESET" "$C_GREEN" "$C_RESET" "${url:+ ${C_CYAN}(${url})${C_RESET}}"
    else
        printf '  %s%-8s%s %sstopped%s %s(mode=%s)%s\n' "$C_BLUE" "tunnel" "$C_RESET" "$C_DIM" "$C_RESET" "$C_DIM" "$TUNNEL_MODE" "$C_RESET"
    fi
    printf '\n'
}

cmd_pair() {
    server_running || die "server is not running"
    local url=""
    url=$(active_tunnel_url || true)
    APP_PORT="$APP_PORT" APP_PAIR_PATH="$APP_PAIR_PATH" APP_CF_URL="$url" node "$PAIR_SCRIPT"
}

cmd_revoke() {
    local confirm=0
    if [ "${1:-}" = "--confirm" ]; then confirm=1; fi
    if [ "$confirm" -eq 0 ]; then
        if [ -t 0 ]; then
            local ans=""
            printf 'Revoke all sessions, passkeys, and tokens? [y/N] '
            IFS= read -r ans || ans=""
            ans="${ans%$'\r'}"
            case "$ans" in
                [Yy]*) confirm=1 ;;
                *) say "cancelled"; return 0 ;;
            esac
        else
            die "pass --confirm in non-interactive mode"
        fi
    fi
    server_running || die "server is not running"
    http_post "http://$APP_HOST:$APP_PORT/_local/revoke" >/dev/null || die "revoke failed"
    ok "all sessions, passkeys, and tokens revoked"
}

cmd_setup() {
    local mode="" hostname="" shared_name="" path_regex="^${APP_ENTRY_PATH}(/.*)?$"
    local token_file="$APP_STATE_DIR/cf.token" bootstrap_shared=0
    while [ "$#" -gt 0 ]; do
        case "$1" in
            --mode) mode="${2:-}"; shift ;;
            --hostname) hostname="${2:-}"; shift ;;
            --shared-tunnel) shared_name="${2:-}"; mode="shared"; shift ;;
            --bootstrap-shared) bootstrap_shared=1; mode="shared"; shared_name="${2:-}"; shift ;;
            --path) path_regex="${2:-}"; shift ;;
            --token-file) token_file="${2:-}"; shift ;;
            --remove) mode="remove" ;;
            --help|-h)
                printf 'Usage: %s setup [--mode shared|dedicated|quick|none] [--remove] [--hostname host] [--shared-tunnel name] [--bootstrap-shared name] [--path regex] [--token-file path]\n' "$APP_NAME"
                return 0
                ;;
            *) die "unknown setup option: $1" ;;
        esac
        shift
    done

    local prev_url="$APP_CF_URL" prev_mode="$TUNNEL_MODE"
    command -v node >/dev/null 2>&1 || die "node is required"
    [ -f "$CF_SETUP_SCRIPT" ] || die "cf-setup.mjs not found at $CF_SETUP_SCRIPT"
    ensure_dirs

    if [ -z "$mode" ]; then
        if [ ! -t 0 ]; then
            die "pass --mode shared|dedicated|quick|none in non-interactive mode"
        fi
        printf '\n%s[%s]%s %sSelect tunnel mode:%s\n' "$C_ACCENT" "$APP_NAME" "$C_RESET" "$C_BOLD" "$C_RESET"
        printf '  %s1)%s %sMode A%s — Shared host tunnel %s(one cloudflared for multiple apps)%s\n' "$C_CYAN" "$C_RESET" "$C_BOLD" "$C_RESET" "$C_DIM" "$C_RESET"
        printf '  %s2)%s %sMode B%s — Dedicated per-app tunnel\n' "$C_CYAN" "$C_RESET" "$C_BOLD" "$C_RESET"
        printf '  %s3)%s %sMode C%s — Quick tunnel %s(ephemeral trycloudflare.com, no API token)%s\n' "$C_CYAN" "$C_RESET" "$C_BOLD" "$C_RESET" "$C_DIM" "$C_RESET"
        printf '  %s4)%s Local / LAN only %s(no tunnel)%s\n' "$C_CYAN" "$C_RESET" "$C_DIM" "$C_RESET"
        printf '  %s5)%s Remove / clean up %s(delete route/tunnel & reset local config)%s\n' "$C_CYAN" "$C_RESET" "$C_DIM" "$C_RESET"
        local choice=""
        printf '\n%sSelect [1-5]%s %s(default 2)%s: ' "$C_BOLD" "$C_RESET" "$C_DIM" "$C_RESET"
        IFS= read -r choice || choice="2"
        choice="${choice%$'\r'}"
        printf '\n'
        case "${choice:-2}" in
            1) mode="shared" ;;
            2) mode="dedicated" ;;
            3) mode="quick" ;;
            4) mode="none" ;;
            5) mode="remove" ;;
            *) die "invalid choice: $choice" ;;
        esac
    fi

    if [ "$mode" = "remove" ]; then
        if [ -z "$prev_url" ] && [ "$prev_mode" = "none" ]; then
            say "nothing configured to remove"
            printf '\n'
            return 0
        fi
        local rm_host="${prev_url#https://}"
        rm_host="${rm_host#http://}"
        rm_host="${rm_host%%/*}"
        if [ "$prev_mode" = "shared" ] || [ "$prev_mode" = "dedicated" ]; then
            [ -n "$hostname" ] && rm_host="$hostname"
            [ -n "$rm_host" ] || die "cannot determine configured hostname to remove"
            local rm_api_token="${CLOUDFLARE_API_TOKEN:-}"
            if [ -z "$rm_api_token" ] && [ -t 0 ]; then
                printf '%sCLOUDFLARE_API_TOKEN%s %s(hidden, to remove Cloudflare route/tunnel)%s: ' "$C_BOLD" "$C_RESET" "$C_DIM" "$C_RESET"
                IFS= read -r -s rm_api_token || rm_api_token=""
                printf '\n\n'
                rm_api_token="${rm_api_token%$'\r'}"
            fi
            [ -n "$rm_api_token" ] || die "CLOUDFLARE_API_TOKEN is required to remove Cloudflare resources"
            local rm_out=""
            if [ "$prev_mode" = "shared" ]; then
                [ -z "$shared_name" ] && [ -n "$APP_SHARED_TUNNEL" ] && shared_name="$APP_SHARED_TUNNEL"
                if [ -z "$shared_name" ]; then
                    # Auto-detect owning shared tunnel from the hostname's CNAME record.
                    shared_name=$(CLOUDFLARE_API_TOKEN="$rm_api_token" node -e '
const [host] = process.argv.slice(1);
const token = process.env.CLOUDFLARE_API_TOKEN || "";
let accId = process.env.CLOUDFLARE_ACCOUNT_ID || "";
async function get(p) {
  const r = await fetch(`https://api.cloudflare.com/client/v4${p}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10000),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.success !== true) throw new Error("api error");
  return d.result;
}
(async () => {
  if (!accId) {
    const accs = await get("/accounts");
    if (Array.isArray(accs) && accs.length === 1) accId = accs[0].id;
    else process.exit(1);
  }
  const zones = await get("/zones?status=active&per_page=50");
  const zone = zones
    .filter((z) => z.account?.id === accId && (host === z.name || host.endsWith("." + z.name)))
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (!zone) process.exit(1);
  const recs = await get(`/zones/${zone.id}/dns_records?name=${encodeURIComponent(host)}`);
  if (!Array.isArray(recs) || recs.length !== 1 || recs[0].type !== "CNAME") process.exit(1);
  const m = /^([a-f0-9-]{36})\.cfargotunnel\.com$/i.exec(recs[0].content || "");
  if (!m) process.exit(1);
  const tunnels = await get(`/accounts/${accId}/cfd_tunnel?is_deleted=false`);
  const found = (tunnels || []).find((t) => t.id === m[1]);
  if (!found) process.exit(1);
  process.stdout.write(found.name);
})().catch(() => process.exit(1));
' "$rm_host" || true)
                fi
                if [ -z "$shared_name" ] && [ -t 0 ]; then
                    local rm_rows=() rm_line="" rm_tname="" rm_tstatus="" rm_idx=0 rm_pick=""
                    while IFS= read -r rm_line; do
                        [ -n "$rm_line" ] && rm_rows+=("$rm_line")
                    done < <(CLOUDFLARE_API_TOKEN="$rm_api_token" node -e '
const token = process.env.CLOUDFLARE_API_TOKEN || "";
let accId = process.env.CLOUDFLARE_ACCOUNT_ID || "";
async function get(p) {
  const r = await fetch(`https://api.cloudflare.com/client/v4${p}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10000),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.success !== true) throw new Error("list failed");
  return d.result;
}
(async () => {
  if (!accId) {
    const accs = await get("/accounts");
    if (Array.isArray(accs) && accs.length === 1) accId = accs[0].id;
    else process.exit(1);
  }
  const list = await get(`/accounts/${accId}/cfd_tunnel?is_deleted=false`);
  for (const t of list || []) console.log(`${t.name}\t${t.status || "unknown"}`);
})().catch(() => process.exit(1));
')
                    if [ "${#rm_rows[@]}" -gt 0 ]; then
                        printf '%s[%s]%s %sSelect shared tunnel to detach %s from:%s\n' "$C_ACCENT" "$APP_NAME" "$C_RESET" "$C_BOLD" "$rm_host" "$C_RESET"
                        for rm_line in "${rm_rows[@]}"; do
                            rm_idx=$((rm_idx + 1))
                            rm_tname="${rm_line%%$'\t'*}"
                            rm_tstatus="${rm_line#*$'\t'}"
                            printf '  %s%d)%s %s %s(%s)%s\n' "$C_CYAN" "$rm_idx" "$C_RESET" "$rm_tname" "$C_DIM" "$rm_tstatus" "$C_RESET"
                        done
                        printf '\n%sSelect [1-%d]%s: ' "$C_BOLD" "$rm_idx" "$C_RESET"
                        IFS= read -r rm_pick || rm_pick=""
                        rm_pick="${rm_pick%$'\r'}"
                        case "$rm_pick" in ''|*[!0-9]*) die "invalid selection: $rm_pick" ;; esac
                        if [ "$rm_pick" -lt 1 ] || [ "$rm_pick" -gt "$rm_idx" ]; then die "selection out of range: $rm_pick"; fi
                        rm_line="${rm_rows[$((rm_pick - 1))]}"
                        shared_name="${rm_line%%$'\t'*}"
                        printf '\n'
                    fi
                fi
                [ -n "$shared_name" ] || die "pass --shared-tunnel <name>"
                rm_out=$(CLOUDFLARE_API_TOKEN="$rm_api_token" node "$CF_SETUP_SCRIPT" -- \
                    --remove-route --shared-tunnel "$shared_name" --hostname "$rm_host")
                printf '\n%s[%s]%s %sCleanup summary:%s\n' "$C_ACCENT" "$APP_NAME" "$C_RESET" "$C_BOLD" "$C_RESET"
                case "$rm_out" in
                    *'"removedRoute":true'*) printf '  %s✓%s Detached route %s%s%s from shared tunnel %s%s%s\n' "$C_GREEN" "$C_RESET" "$C_CYAN" "$rm_host" "$C_RESET" "$C_BOLD" "$shared_name" "$C_RESET" ;;
                    *) printf '  %s-%s Route %s%s%s not found on shared tunnel %s%s%s\n' "$C_DIM" "$C_RESET" "$C_CYAN" "$rm_host" "$C_RESET" "$C_BOLD" "$shared_name" "$C_RESET" ;;
                esac
                case "$rm_out" in
                    *'"removedDns":true'*) printf '  %s✓%s Deleted DNS CNAME %s%s%s\n' "$C_GREEN" "$C_RESET" "$C_CYAN" "$rm_host" "$C_RESET" ;;
                    *) printf '  %s-%s DNS CNAME %s%s%s not found\n' "$C_DIM" "$C_RESET" "$C_CYAN" "$rm_host" "$C_RESET" ;;
                esac
                printf '  %s✓%s Kept shared tunnel %s%s%s and other routes untouched\n' "$C_GREEN" "$C_RESET" "$C_BOLD" "$shared_name" "$C_RESET"
            else
                rm_out=$(CLOUDFLARE_API_TOKEN="$rm_api_token" node "$CF_SETUP_SCRIPT" -- \
                    --delete-dedicated --hostname "$rm_host" --token-file "$token_file")
                printf '\n%s[%s]%s %sCleanup summary:%s\n' "$C_ACCENT" "$APP_NAME" "$C_RESET" "$C_BOLD" "$C_RESET"
                case "$rm_out" in
                    *'"removedDns":true'*) printf '  %s✓%s Deleted DNS CNAME %s%s%s\n' "$C_GREEN" "$C_RESET" "$C_CYAN" "$rm_host" "$C_RESET" ;;
                    *) printf '  %s-%s DNS CNAME %s%s%s not found\n' "$C_DIM" "$C_RESET" "$C_CYAN" "$rm_host" "$C_RESET" ;;
                esac
                printf '  %s✓%s Deleted dedicated tunnel for %s%s%s\n' "$C_GREEN" "$C_RESET" "$C_CYAN" "$rm_host" "$C_RESET"
            fi
            unset rm_api_token
        else
            printf '\n%s[%s]%s %sCleanup summary:%s\n' "$C_ACCENT" "$APP_NAME" "$C_RESET" "$C_BOLD" "$C_RESET"
        fi
        tunnel_off
        rm -f "$APP_CONFIG_FILE" "$CF_URL_FILE" "$CF_MODE_FILE" "$APP_STATE_DIR/cf.token"
        printf '  %s✓%s Removed local config & tunnel state files\n' "$C_GREEN" "$C_RESET"
        if server_running; then
            node -e '
fetch(`http://${process.argv[1]}:${process.argv[2]}/_local/revoke`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ resetTotp: true, resetPasskeys: true, revokeBearer: true }),
}).then(r => { if (!r.ok) process.exit(1); }).catch(() => process.exit(1));
' "$APP_HOST" "$APP_PORT" && printf '  %s✓%s Revoked all sessions, TOTP secret, passkeys, and Bearer tokens\n' "$C_GREEN" "$C_RESET" || die "failed to revoke auth state"
        else
            rm -f "$APP_STATE_DIR/auth.json"
            printf '  %s✓%s Cleared local auth.json (sessions, TOTP, passkeys, Bearer tokens)\n' "$C_GREEN" "$C_RESET"
        fi
        printf '\n'
        return 0
    fi

    if [ "$mode" = "quick" ] || [ "$mode" = "none" ]; then
        TUNNEL_MODE="$mode"
        node -e '
const fs = require("fs");
const [file, mode] = process.argv.slice(1);
let lines = [];
try { lines = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(l => l && !/^TUNNEL_MODE=/.test(l)); } catch {}
lines.push(`TUNNEL_MODE=${mode}`);
fs.writeFileSync(file, lines.join("\n") + "\n", { mode: 0o600 });
' "$APP_CONFIG_FILE" "$mode"
        ok "saved TUNNEL_MODE=$mode to $APP_CONFIG_FILE"
        return 0
    fi

    if [ "$mode" != "shared" ] && [ "$mode" != "dedicated" ]; then
        die "invalid mode: $mode (expected shared|dedicated|quick|none)"
    fi

    if [ -z "$hostname" ] && [ -t 0 ]; then
        printf '%sPublic hostname%s %s(e.g. app.example.com)%s: ' "$C_BOLD" "$C_RESET" "$C_DIM" "$C_RESET"
        IFS= read -r hostname || hostname=""
        hostname="${hostname%$'\r'}"
        printf '\n'
    fi
    [ -n "$hostname" ] || die "hostname is required"

    if [ "$mode" = "shared" ] && [ -z "$shared_name" ] && [ -t 0 ]; then
        local cf_list_token="${CLOUDFLARE_API_TOKEN:-}"
        if [ -z "$cf_list_token" ]; then
            printf '%sCLOUDFLARE_API_TOKEN%s %s(hidden, to list tunnels & configure)%s: ' "$C_BOLD" "$C_RESET" "$C_DIM" "$C_RESET"
            IFS= read -r -s cf_list_token || cf_list_token=""
            printf '\n'
            cf_list_token="${cf_list_token%$'\r'}"
            CLOUDFLARE_API_TOKEN="$cf_list_token"
        fi
        [ -n "$cf_list_token" ] || die "CLOUDFLARE_API_TOKEN is required"

        local tunnel_rows=() line tname tstatus idx=0 pick=""
        while IFS= read -r line; do
            [ -n "$line" ] && tunnel_rows+=("$line")
        done < <(CLOUDFLARE_API_TOKEN="$cf_list_token" node -e '
const token = process.env.CLOUDFLARE_API_TOKEN || "";
let accId = process.env.CLOUDFLARE_ACCOUNT_ID || "";
async function get(p) {
  const r = await fetch(`https://api.cloudflare.com/client/v4${p}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10000),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.success !== true) throw new Error((d.errors || []).map(e => e.message).join("; ") || `HTTP ${r.status}`);
  return d.result;
}
(async () => {
  if (!accId) {
    const accs = await get("/accounts");
    if (Array.isArray(accs) && accs.length === 1) accId = accs[0].id;
    else process.exit(1);
  }
  const list = await get(`/accounts/${accId}/cfd_tunnel?is_deleted=false`);
  for (const t of list || []) console.log(`${t.name}\t${t.status || "unknown"}`);
})().catch(() => process.exit(1));
')
        [ "${#tunnel_rows[@]}" -gt 0 ] || die "no existing shared tunnels found (use --bootstrap-shared <name> to create one)"

        printf '\n%s[%s]%s %sChoose an existing Cloudflare tunnel:%s\n' "$C_ACCENT" "$APP_NAME" "$C_RESET" "$C_BOLD" "$C_RESET"
        for line in "${tunnel_rows[@]}"; do
            idx=$((idx + 1))
            tname="${line%%$'\t'*}"
            tstatus="${line#*$'\t'}"
            if [ "$tstatus" = "healthy" ]; then
                printf '  %s%d)%s %s%s%s %s(%s)%s\n' "$C_CYAN" "$idx" "$C_RESET" "$C_BOLD" "$tname" "$C_RESET" "$C_GREEN" "$tstatus" "$C_RESET"
            else
                printf '  %s%d)%s %s %s(%s)%s\n' "$C_CYAN" "$idx" "$C_RESET" "$tname" "$C_DIM" "$tstatus" "$C_RESET"
            fi
        done
        printf '\n%sSelect [1-%d]%s: ' "$C_BOLD" "$idx" "$C_RESET"
        IFS= read -r pick || pick=""
        pick="${pick%$'\r'}"
        case "$pick" in
            ''|*[!0-9]*) die "invalid selection: $pick" ;;
        esac
        if [ "$pick" -lt 1 ] || [ "$pick" -gt "$idx" ]; then
            die "selection out of range: $pick"
        fi
        line="${tunnel_rows[$((pick - 1))]}"
        shared_name="${line%%$'\t'*}"
        printf '\n'
    fi
    if [ "$mode" = "shared" ]; then
        [ -n "$shared_name" ] || die "shared tunnel name is required"
    fi

    local cf_api_token="${CLOUDFLARE_API_TOKEN:-}"
    if [ -z "$cf_api_token" ] && [ -t 0 ]; then
        printf '%sCLOUDFLARE_API_TOKEN%s %s(hidden, not saved to config)%s: ' "$C_BOLD" "$C_RESET" "$C_DIM" "$C_RESET"
        IFS= read -r -s cf_api_token || cf_api_token=""
        printf '\n\n'
        cf_api_token="${cf_api_token%$'\r'}"
    fi
    [ -n "$cf_api_token" ] || die "CLOUDFLARE_API_TOKEN is required (env or interactive prompt)"

    local args=()
    if [ "$mode" = "shared" ]; then
        if [ "$bootstrap_shared" -eq 1 ]; then
            CLOUDFLARE_API_TOKEN="$cf_api_token" node "$CF_SETUP_SCRIPT" \
                --bootstrap-shared-tunnel "$shared_name" \
                --token-file "$token_file"
        fi
        args=(--shared-tunnel "$shared_name" --hostname "$hostname" --service "http://$APP_HOST:$APP_PORT" --path "$path_regex" --config-file "$APP_CONFIG_FILE" --env-prefix APP)
    else
        args=(--hostname "$hostname" --service "http://$APP_HOST:$APP_PORT" --path "$path_regex" --token-file "$token_file" --config-file "$APP_CONFIG_FILE" --env-prefix APP)
    fi

    CLOUDFLARE_API_TOKEN="$cf_api_token" node "$CF_SETUP_SCRIPT" -- "${args[@]}"
    unset cf_api_token
    ok "configured $mode tunnel for https://$hostname (saved to $APP_CONFIG_FILE)"

    local next_url="https://$hostname"
    if [ "$prev_mode" != "$mode" ] || { [ -n "$prev_url" ] && [ "$prev_url" != "$next_url" ]; }; then
        if server_running; then
            node -e '
fetch(`http://${process.argv[1]}:${process.argv[2]}/_local/revoke`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ resetTotp: true, resetPasskeys: true, revokeBearer: true }),
}).then(r => { if (!r.ok) process.exit(1); }).catch(() => process.exit(1));
' "$APP_HOST" "$APP_PORT" && ok "setup changed: revoked all sessions, TOTP, passkeys, and tokens" || die "failed to revoke auth state"
        elif [ -f "$APP_STATE_DIR/auth.json" ]; then
            rm -f "$APP_STATE_DIR/auth.json"
            ok "setup changed: cleared $APP_STATE_DIR/auth.json (fresh TOTP & passkeys on next start)"
        fi
    fi
}

load_config
cmd="${1:-status}"
if [ "$#" -gt 0 ]; then shift; fi

case "$cmd" in
    setup) cmd_setup "$@" ;;
    start) cmd_start "$@" ;;
    stop) tunnel_off; stop_server ;;
    status) cmd_status ;;
    pair) cmd_pair ;;
    revoke) cmd_revoke "$@" ;;
    help|-h|--help)
        printf 'Usage: %s {setup|start [--no-tunnel|--quick]|stop|status|pair|revoke [--confirm]}\n' "$APP_NAME"
        ;;
    *) die "unknown command: $cmd" ;;
esac
