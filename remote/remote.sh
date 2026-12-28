#!/usr/bin/env bash
# ---
# name: remote.sh
# description: Remote Hub controller for hihi --remote (Mode 1 LAN + Mode 2 Cloudflare).
# version: 2.3.5
# updated: 2026.12.25
# ---
set -euo pipefail
umask 077
[ -n "${HIHI_OWNER:-}" ] || { printf 'Use hihi remote\n' >&2; exit 1; }

src="$0"
case "$src" in */*) ;; *) src=$(command -v "$src" 2>/dev/null || printf '%s' "$0") ;; esac
REMOTE_DIR=$(cd "$(dirname "$src")" && pwd -P)
HUB_DIR="$REMOTE_DIR/../hub"
STATE_DIR="${HIHI_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/hihi}"
PORT="${HIHI_REMOTE_PORT:-8765}"
PID_FILE="$STATE_DIR/remote.pid"
LOG_FILE="$STATE_DIR/remote.log"
MANUAL_FLAG="$STATE_DIR/remote.manual"
CF_PID_FILE="$STATE_DIR/cf.pid"
CF_LOG_FILE="$STATE_DIR/cf.log"
CF_URL_FILE="$STATE_DIR/cf.url"
CF_QUICK_FLAG="$STATE_DIR/cf.quick"
CF_QUICK="${HIHI_CF_QUICK:-0}"
CF_CONTAINER="hihi-cf"
CLI_IMAGE="${HIHI_CLI_IMAGE:-hihi-cli:latest}"
USE_CF="${HIHI_REMOTE_CF:-1}"
USE_LOCAL="${HIHI_REMOTE_LOCAL:-1}"
USE_LAN="${HIHI_REMOTE_LAN:-0}"
AUTH_MODE="${HIHI_REMOTE_AUTH:-auto}"
owner_label="hihi.owner=$HIHI_OWNER"
case "$USE_CF" in 0|off|OFF|false|FALSE|no|NO) USE_CF=0 ;; *) USE_CF=1 ;; esac
case "$USE_LOCAL" in 0|off|OFF|false|FALSE|no|NO) USE_LOCAL=0 ;; *) USE_LOCAL=1 ;; esac
case "$USE_LAN" in 1|on|ON|true|TRUE|yes|YES) USE_LAN=1 ;; *) USE_LAN=0 ;; esac

die() { printf '\033[1;31m[hihi-remote]\033[0m %s\n\n' "$1" >&2; exit 1; }

require_node() {
    command -v node >/dev/null 2>&1 || die "node is required on host for hihi remote"
}

get_mdns_host() {
    local h=""
    if command -v scutil >/dev/null 2>&1; then
        h=$(scutil --get LocalHostName 2>/dev/null || true)
    fi
    [ -n "$h" ] || h=$(hostname -s 2>/dev/null || true)
    [ -n "$h" ] && printf '%s.local\n' "$h" || true
}

get_lan_ip() {
    local ip="" iface
    if command -v ipconfig >/dev/null 2>&1; then
        for iface in en0 en1 en2 en3; do
            ip=$(ipconfig getifaddr "$iface" 2>/dev/null || true)
            [ -n "$ip" ] && { printf '%s\n' "$ip"; return 0; }
        done
    fi
    if command -v hostname >/dev/null 2>&1; then
        ip=$(hostname -I 2>/dev/null | awk '{print $1}' || true)
        [ -n "$ip" ] && { printf '%s\n' "$ip"; return 0; }
    fi
    printf '127.0.0.1\n'
}

http_get() {
    if command -v curl >/dev/null 2>&1; then
        curl -q --noproxy '*' -fsS --max-time 2 "$1" 2>/dev/null
    else
        node -e "fetch(process.argv[1], {signal:AbortSignal.timeout(2000)}).then(r=>r.ok?r.text():Promise.reject(r.status)).then(t=>process.stdout.write(t)).catch(()=>process.exit(1))" "$1" 2>/dev/null
    fi
}

http_post() {
    if command -v curl >/dev/null 2>&1; then
        curl -q --noproxy '*' -fsS --max-time 2 -X POST "$1" 2>/dev/null
    else
        node -e "fetch(process.argv[1],{method:'POST',signal:AbortSignal.timeout(2000)}).then(r=>r.ok?r.text():Promise.reject(r.status)).then(t=>process.stdout.write(t)).catch(()=>process.exit(1))" "$1" 2>/dev/null
    fi
}

json_get() {
    printf '%s' "$1" | node -e 'try{const v=JSON.parse(require("fs").readFileSync(0,"utf8"))[process.argv[1]];if(v!=null)console.log(typeof v==="boolean"?(v?"1":"0"):v)}catch{}' "$2"
}

owned_pid() {
    local pid="$1" match="$2" cmd
    [[ "$pid" =~ ^[1-9][0-9]*$ ]] && kill -0 "$pid" 2>/dev/null || return 1
    if [ -r "/proc/$pid/cmdline" ]; then cmd=$(tr '\000' ' ' < "/proc/$pid/cmdline")
    else cmd=$(ps -p "$pid" -o command= 2>/dev/null) || return 1; fi
    case "$cmd" in *"$match"*) return 0 ;; *) return 1 ;; esac
}

# A live Hub may still be listening on the port configured before an update.
hub_process_running() {
    [ -s "$PID_FILE" ] && owned_pid "$(<"$PID_FILE")" "$REMOTE_DIR/hub.mjs"
}

hub_running() {
    local pid reply
    [ -s "$PID_FILE" ] || return 1
    pid=$(<"$PID_FILE")
    owned_pid "$pid" "$REMOTE_DIR/hub.mjs" || return 1
    reply=$(http_get "http://127.0.0.1:$PORT/_local/health") || return 1
    [ "$(json_get "$reply" pid)" = "$pid" ]
}

ensure_hub() {
    require_node
    mkdir -p "$STATE_DIR"
    chmod 700 "$STATE_DIR" 2>/dev/null || true
    if hub_running; then return 0; fi
    if hub_process_running; then
        die "hub is running but not responding on port $PORT. Check HIHI_REMOTE_PORT."
    fi
    local bind_host="127.0.0.1" hub_cf_url="${HIHI_CF_URL:-}"
    [ "$USE_LAN" -eq 1 ] && bind_host="0.0.0.0"
    [ "$CF_QUICK" = 1 ] && hub_cf_url=""
    # Do not give the hub tunnel or API credentials from the host environment.
    nohup env -i PATH="$PATH" HOME="$HOME" HIHI_OWNER="$HIHI_OWNER" \
        HIHI_REMOTE_PORT="$PORT" HIHI_REMOTE_HOST="$bind_host" HIHI_REMOTE_AUTH="$AUTH_MODE" \
        HIHI_CF_URL="$hub_cf_url" HIHI_STATE_DIR="$STATE_DIR" \
        node "$REMOTE_DIR/hub.mjs" >/dev/null 2>> "$LOG_FILE" < /dev/null &
    local child=$!
    printf '%s\n' "$child" > "$PID_FILE"
    local i=0
    while [ "$i" -lt 30 ]; do
        if hub_running; then
            return 0
        fi
        sleep 0.1
        i=$((i + 1))
    done
    if owned_pid "$child" "$REMOTE_DIR/hub.mjs"; then kill "$child"; fi
    rm -f "$PID_FILE"
    die "failed to start Remote Hub (check $LOG_FILE)"
}

cf_id() {
    docker ps "$@" --no-trunc -q --filter "label=$owner_label" --filter label=hihi.tunnel=1 --filter "name=^/hihi-cf$"
}
cf_running() {
    if [ -s "$CF_PID_FILE" ] && owned_pid "$(<"$CF_PID_FILE")" "cloudflared tunnel --no-autoupdate"; then return 0; fi
    [ -n "$(cf_id 2>/dev/null)" ]
}

cf_get_url() {
    if ! cf_running; then
        rm -f "$CF_URL_FILE"
        return 1
    fi
    if [ "$CF_QUICK" != 1 ] && [ ! -f "$CF_QUICK_FLAG" ] && [ -n "${HIHI_CF_URL:-}" ]; then
        printf '%s\n' "${HIHI_CF_URL%/}"
        return 0
    fi
    if [ -s "$CF_URL_FILE" ]; then
        cat "$CF_URL_FILE"
        return 0
    fi
    local url=""
    if [ -f "$CF_LOG_FILE" ]; then
        url=$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$CF_LOG_FILE" 2>/dev/null | tail -n 1 || true)
    fi
    local cid
    if [ -z "$url" ] && cid=$(cf_id) && [ -n "$cid" ]; then
        url=$(docker logs --tail 100 "$cid" 2>&1 | grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' | tail -n 1 || true)
    fi
    [ -n "$url" ] && { printf '%s\n' "$url" > "$CF_URL_FILE"; printf '%s\n' "$url"; return 0; }
    return 1
}

cf_off() {
    local stopped=0
    if [ -f "$CF_PID_FILE" ]; then
        local pid
        pid=$(<"$CF_PID_FILE")
        if owned_pid "$pid" "cloudflared tunnel --no-autoupdate"; then
            kill "$pid" || die "failed to stop cloudflared"
            stopped=1
        fi
        rm -f "$CF_PID_FILE"
    fi
    local cid
    cid=$(cf_id -a) || die "cannot check Docker tunnel ownership"
    if [ -n "$cid" ]; then
        docker rm -f "$cid" >/dev/null || die "failed to stop tunnel"
        stopped=1
    fi
    rm -f "$CF_URL_FILE" "$CF_QUICK_FLAG"
    if [ "${1:-}" != "--quiet" ]; then
        if [ "$stopped" -eq 1 ]; then
            printf '\033[1;35m[hihi-remote]\033[0m cloudflare tunnel stopped\n\n'
        else
            printf '\033[1;35m[hihi-remote]\033[0m cloudflare tunnel not running\n\n'
        fi
    fi
}

cf_on() {
    if cf_running; then
        local cur_url
        cur_url=$(cf_get_url || true)
        printf '\033[1;35m[hihi-remote]\033[0m cloudflare tunnel already running%s\n' "${cur_url:+ ($cur_url)}"
        return 0
    fi
    local use_token="${HIHI_CF_TOKEN:-}"
    [ "$CF_QUICK" = 1 ] && use_token=""
    rm -f "$CF_URL_FILE" "$CF_LOG_FILE" "$CF_QUICK_FLAG"
    if command -v cloudflared >/dev/null 2>&1; then
        if [ -n "$use_token" ]; then
            TUNNEL_TOKEN="$use_token" nohup cloudflared tunnel --no-autoupdate run > "$CF_LOG_FILE" 2>&1 < /dev/null &
        else
            nohup cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:$PORT" > "$CF_LOG_FILE" 2>&1 < /dev/null &
        fi
        printf '%s\n' "$!" > "$CF_PID_FILE"
    else
        local image_owner
        image_owner=$(docker image inspect -f '{{index .Config.Labels "hihi.owner"}}' "$CLI_IMAGE") || die "cloudflared unavailable and $CLI_IMAGE not built"
        [ "$image_owner" = "$HIHI_OWNER" ] || die "refusing to send tunnel credentials to an unverified image. Run hihi update first."
        local cid
        cid=$(cf_id -a) || die "cannot check existing tunnel"
        if [ -n "$cid" ]; then docker rm "$cid" >/dev/null; fi
        local options=(--name "$CF_CONTAINER" --label "$owner_label" --label hihi.tunnel=1 --label com.docker.compose.project=hihi
                       --add-host=host.docker.internal:host-gateway --log-opt max-size=4m --log-opt max-file=2)
        if [ -n "$use_token" ]; then
            TUNNEL_TOKEN="$use_token" docker run -d "${options[@]}" -e TUNNEL_TOKEN \
                "$CLI_IMAGE" cloudflared tunnel --no-autoupdate run >/dev/null
        else
            docker run -d "${options[@]}" "$CLI_IMAGE" cloudflared tunnel --no-autoupdate --url "http://host.docker.internal:$PORT" >/dev/null
        fi
    fi

    local url="" i=0
    if [ -n "$use_token" ]; then
        url="${HIHI_CF_URL:-}"
        sleep 1
        if ! cf_running; then
            cf_off --quiet
            die "cloudflare tunnel failed"
        fi
    else
        : > "$CF_QUICK_FLAG"
        while [ "$i" -lt 60 ]; do
            if ! cf_running; then
                cf_off --quiet
                die "cloudflare tunnel exited"
            fi
            url=$(cf_get_url || true)
            [ -n "$url" ] && break
            sleep 0.25
            i=$((i + 1))
        done
        [ -n "$url" ] || { cf_off --quiet; die "timed out waiting for trycloudflare.com URL"; }
    fi

    if [ -z "$url" ]; then
        printf '\033[1;35m[hihi-remote]\033[0m cloudflare tunnel started (set HIHI_CF_URL in hihi.conf to print cf URL)\n'
    fi
}

print_qr() {
    local resp token local_resp="" local_token="" ip mdns="" lan_url="" mdns_url="" local_url="" cf_base="" cf_pair_url=""
    local health totp_uri="" totp_secret=""
    resp=$(http_post "http://127.0.0.1:$PORT/_local/pair") || die "failed to request pairing token"
    token=$(json_get "$resp" token)
    [ -n "$token" ] || die "invalid pairing response"

    if [ "$USE_LAN" -eq 1 ]; then
        ip=$(get_lan_ip)
        lan_url="http://${ip}:${PORT}/pair?t=${token}"
        mdns=$(get_mdns_host)
        [ -n "$mdns" ] && mdns_url="http://${mdns}:${PORT}/pair?t=${token}"
        printf '\n\033[1;33m[hihi-remote] WARNING: LAN mode uses plain HTTP — for local testing only, do not use on public Wi-Fi.\033[0m\n'
    fi
    if [ "$USE_LOCAL" -eq 1 ]; then
        local_resp=$(http_post "http://127.0.0.1:$PORT/_local/pair" || true)
        local_token=$(json_get "$local_resp" token)
        [ -n "$local_token" ] && local_url="http://127.0.0.1:${PORT}/pair?t=${local_token}"
    fi
    if [ "$USE_CF" -eq 1 ]; then
        cf_base=$(cf_get_url || true)
        [ -n "$cf_base" ] && cf_pair_url="${cf_base%/}/pair?t=${token}"
    fi

    health=$(http_get "http://127.0.0.1:$PORT/_local/health" || true)
    totp_uri=$(json_get "$health" totpUri)
    totp_secret=$(json_get "$health" totpSecret)
    if [ "$AUTH_MODE" != none ] && [ -n "$totp_uri" ]; then
        local totp_qr_url
        totp_qr_url="http://127.0.0.1:${PORT}/_local/qr?u=$(printf '%s' "$totp_uri" | node -e 'console.log(encodeURIComponent(require("fs").readFileSync(0,"utf8")))')"
        printf '\n\033[1;35m[hihi-remote]\033[0m 2FA Setup — scan once in Authenticator app (secret: \033[1;33m%s\033[0m):\n' "$totp_secret"
        printf '  \033[1;34m%-6s\033[0m \033[1;36m%s\033[0m\n' "qr" "$totp_qr_url"
        if command -v qrencode >/dev/null 2>&1; then
            printf '\n'
            printf '%s' "$totp_uri" | qrencode -t UTF8 -m 2
        fi
    fi

    if [ -n "$local_url" ]; then
        printf '\n\033[1;35m[hihi-remote]\033[0m Local access (this machine):\n'
        printf '  \033[1;34m%-16s\033[0m \033[1;36m%s\033[0m\n' "local" "$local_url"
    fi
    if [ -n "$cf_pair_url" ] || [ -n "$lan_url" ] || [ -n "$mdns_url" ]; then
        printf '\n\033[1;35m[hihi-remote]\033[0m Remote pairing (valid 10m, single-use — run \x27hihi remote on\x27 for another device):\n'
        [ -n "$cf_pair_url" ] && printf '  \033[1;34m%-16s\033[0m \033[1;36m%s\033[0m\n' "cloudflared" "$cf_pair_url"
        [ -n "$lan_url" ] && printf '  \033[1;34m%-16s\033[0m \033[1;36m%s\033[0m\n' "lan (test)" "$lan_url"
        [ -n "$mdns_url" ] && printf '  \033[1;34m%-16s\033[0m \033[1;36m%s\033[0m\n' "mdns (test)" "$mdns_url"
    fi
    local qr_target="" qr_label=""
    if [ -n "$cf_pair_url" ]; then qr_target="$cf_pair_url"; qr_label="cloudflared"
    elif [ -n "$lan_url" ]; then qr_target="$lan_url"; qr_label="lan"
    elif [ -n "$mdns_url" ]; then qr_target="$mdns_url"; qr_label="mdns"
    elif [ -n "$local_url" ]; then qr_target="$local_url"; qr_label="local"
    fi
    if [ -n "$qr_target" ]; then
        local pair_qr_url
        pair_qr_url="http://127.0.0.1:${PORT}/_local/qr?u=$(printf '%s' "$qr_target" | node -e 'console.log(encodeURIComponent(require("fs").readFileSync(0,"utf8")))')"
        printf '\n\033[1;35m[hihi-remote]\033[0m QR code (%s):\n' "$qr_label"
        printf '  \033[1;34m%-16s\033[0m \033[1;36m%s\033[0m\n' "qr link" "$pair_qr_url"
        if command -v qrencode >/dev/null 2>&1; then
            printf '\n'
            printf '%s' "$qr_target" | qrencode -t UTF8 -m 2
        else
            printf '  \033[2m(tip: install qrencode for terminal QR, or open qr link above)\033[0m\n'
        fi
    fi
    printf '\n'
}

show_status() {
    local compact="${1:-0}" cols="${HIHI_COLS:-100}"
    local ip health="" paired_info="" hub_urls=""
    printf '\033[1;36mRemote:\033[0m\n'
    if hub_running; then
        [ "$USE_LAN" -eq 1 ] && { ip=$(get_lan_ip); hub_urls="http://$ip:$PORT · "; }
        hub_urls="${hub_urls}http://127.0.0.1:$PORT"
        health=$(http_get "http://127.0.0.1:$PORT/_local/health" || true)
    else
        [ -f "$STATE_DIR/remote.json" ] && health=$(cat "$STATE_DIR/remote.json" 2>/dev/null || true)
    fi
    paired_info=$(printf '%s' "$health" | node -e '
        try {
            const j = JSON.parse(require("fs").readFileSync(0,"utf8") || "{}");
            const devs = Array.isArray(j.devices) ? j.devices : [];
            if (devs.length) {
                console.log(devs.length + " device" + (devs.length > 1 ? "s" : ""));
                for (const d of devs) console.log("DEV\t" + (d.label || "Device") + "\t" + (d.pairedAt || ""));
            } else if (j.paired) {
                console.log("yes");
            } else {
                console.log("none");
            }
        } catch { console.log("none"); }
    ' 2>/dev/null || printf 'none\n')
    local paired_summary="none"
    IFS= read -r paired_summary <<< "$paired_info"
    if [ "$compact" -eq 1 ]; then
        local cfu="" cf_str="off" hub_str scount
        if [ -n "$hub_urls" ]; then
            local hub_ver inst_ver=""
            hub_ver=$(json_get "$health" version)
            [ -r "$REMOTE_DIR/../VERSION" ] && { IFS= read -r inst_ver < "$REMOTE_DIR/../VERSION" || true; inst_ver="${inst_ver%$'\r'}"; }
            if [ -n "$hub_ver" ] && [ -n "$inst_ver" ] && [ "$hub_ver" != "$inst_ver" ]; then
                hub_str="\033[1;33mrunning v${hub_ver} (restart for v${inst_ver})\033[0m ($hub_urls)"
            else
                hub_str="\033[1;32mrunning\033[0m ($hub_urls)"
            fi
        else
            hub_str="\033[1;33mstopped\033[0m"
        fi
        if cf_running; then
            cfu=$(cf_get_url || true)
            cf_str="\033[1;32mon\033[0m${cfu:+ ($cfu)}"
        else
            cf_str="\033[2moff\033[0m"
        fi
        scount=$(docker ps -q --filter "label=$owner_label" --filter "label=hihi.remote=1" --filter "name=^/hihi-cli-" 2>/dev/null | wc -l | tr -d ' ' || echo 0)
        if [ "$cols" -ge 95 ] 2>/dev/null; then
            printf '  \033[1;34m%-6s\033[0m %b  \033[2m·\033[0m  \033[1;34mcf\033[0m %b\n' "hub" "$hub_str" "$cf_str"
            printf '  \033[1;34m%-6s\033[0m %s  \033[2m·\033[0m  \033[1;34msessions\033[0m %s active\n\n' "paired" "$paired_summary" "$scount"
        else
            printf '  \033[1;34m%-6s\033[0m %b\n' "hub" "$hub_str"
            printf '  \033[1;34m%-6s\033[0m %b\n' "cf" "$cf_str"
            printf '  \033[1;34m%-6s\033[0m %s \033[2m·\033[0m \033[1;34msessions\033[0m %s active\n\n' "paired" "$paired_summary" "$scount"
        fi
        return 0
    fi
    if [ -n "$hub_urls" ]; then
        printf '  \033[1;34m%-10s\033[0m \033[1;32mrunning\033[0m (%s)\n' "hub" "$hub_urls"
    else
        printf '  \033[1;34m%-10s\033[0m \033[1;33mstopped\033[0m\n' "hub"
    fi
    if cf_running; then
        local cfu
        cfu=$(cf_get_url || true)
        printf '  \033[1;34m%-10s\033[0m \033[1;32mon\033[0m%s\n' "cf" "${cfu:+ ($cfu)}"
    else
        printf '  \033[1;34m%-10s\033[0m \033[2moff\033[0m\n' "cf"
    fi
    local first=1 line lbl ts
    while IFS=$'\t' read -r line lbl ts; do
        if [ "$first" -eq 1 ]; then
            printf '  \033[1;34m%-10s\033[0m %s\n' "paired" "$line"
            first=0
        elif [ "$line" = "DEV" ]; then
            printf '    \033[1;32m%-18s\033[0m \033[2m(%s)\033[0m\n' "$lbl" "$ts"
        fi
    done <<< "$paired_info"
    printf '  \033[1;34m%-10s\033[0m\n' "sessions"
    local list
    list=$(docker ps --filter "label=$owner_label" --filter "label=hihi.remote=1" --filter "name=^/hihi-cli-" --format '{{.Names}}\t{{.Status}}\t{{.Label "hihi.workspace"}}' 2>/dev/null || true)
    if [ -z "$list" ]; then
        printf '    \033[2mnone (run hihi --remote pi in a project)\033[0m\n'
    else
        while IFS=$'\t' read -r name st ws; do
            [ -n "$name" ] || continue
            printf '    \033[1;32m%-18s\033[0m %s  \033[2m(%s)\033[0m\n' "$name" "${ws:-?}" "$st"
        done <<< "$list"
    fi
    printf '\n'
    if [ "${HIHI_DEBUG:-0}" -eq 1 ]; then
        printf '\033[1;36mRemote Logs:\033[0m\n'
        if [ -s "$LOG_FILE" ]; then
            printf '  \033[1;34mhub:\033[0m\n'
            tail -n 20 "$LOG_FILE" | sed 's/^/    /'
        else
            printf '  \033[1;34mhub:\033[0m \033[2mnone\033[0m\n'
        fi
        if [ -s "$CF_LOG_FILE" ]; then
            printf '  \033[1;34mcf:\033[0m\n'
            tail -n 20 "$CF_LOG_FILE" | sed 's/^/    /'
        elif cid=$(cf_id) && [ -n "$cid" ]; then
            printf '  \033[1;34mcf:\033[0m\n'
            docker logs --tail 20 "$cid" 2>&1 | sed 's/^/    /'
        fi
        printf '\n'
    fi
}

stop_api_tunnels() {
    local pf pid
    [ -d "$STATE_DIR/apps/tunnels" ] || return 0
    for pf in "$STATE_DIR/apps/tunnels/"*.pid; do
        [ -s "$pf" ] || continue
        pid=$(<"$pf")
        if owned_pid "$pid" "cloudflared tunnel --no-autoupdate"; then
            kill "$pid" 2>/dev/null || true
        fi
        rm -f "$pf"
    done
}

stop_hub() {
    rm -f "$MANUAL_FLAG"
    cf_off --quiet
    stop_api_tunnels
    if hub_running; then
        http_post "http://127.0.0.1:$PORT/_local/clear-devices" >/dev/null || die "could not clear paired devices"
    elif hub_process_running; then
        die "cannot contact hub to clear devices. Check port $PORT"
    elif [ -f "$STATE_DIR/remote.json" ]; then
        node "$REMOTE_DIR/hub.mjs" --clear-devices
    fi
    if [ -f "$PID_FILE" ]; then
        local pid
        pid=$(<"$PID_FILE")
        if owned_pid "$pid" "$REMOTE_DIR/hub.mjs"; then
            kill "$pid" || die "failed to stop hub"
            printf '\033[1;35m[hihi-remote]\033[0m hub stopped (pid %s)\n\n' "$pid"
        fi
        rm -f "$PID_FILE"
    else
        printf '\033[1;35m[hihi-remote]\033[0m hub not running\n\n'
    fi
}

revoke_sessions() {
    if hub_running; then
        http_post "http://127.0.0.1:$PORT/_local/revoke" >/dev/null || die "revoke failed"
    elif hub_process_running; then
        die "cannot revoke while hub is unreachable"
    else
        if [ -f "$STATE_DIR/apps/keys.json" ]; then
            HIHI_STATE_DIR="$STATE_DIR" node "$HUB_DIR/app-cli.mjs" revoke --all
        fi
        rm -f "$STATE_DIR/remote.json"
    fi
    printf '\033[1;35m[hihi-remote]\033[0m all paired mobile sessions and App keys revoked\n\n'
}

cf_setup() {
    local host="${1:-}" cfg_file svc_url
    if [ -z "$host" ]; then
        if [ -t 0 ]; then
            printf '\033[1;36m[hihi-remote]\033[0m Cloudflare hostname (e.g. hihi.yourdomain.com): '
            IFS= read -r host || host=""
            host="${host%$'\r'}"
        fi
        [ -n "$host" ] || die "Usage: hihi remote setup <hostname>"
    fi
    require_node
    svc_url="http://host.docker.internal:$PORT"
    command -v cloudflared >/dev/null 2>&1 && svc_url="http://127.0.0.1:$PORT"
    cfg_file="${XDG_CONFIG_HOME:-$HOME/.config}/hihi/hihi.conf"
    HIHI_CFG_FILE="$cfg_file" node "$HUB_DIR/cf-setup.mjs" "$host" "$svc_url"
    if hub_running; then printf '[hihi] Restart Remote Hub to use the new hostname.\n'; fi
}

remote_on() {
    mkdir -p "$STATE_DIR"
    if [ "$USE_CF" = 1 ] && [ -z "${HIHI_CF_TOKEN:-}" ] && [ -n "${HIHI_CF_URL:-}" ]; then
        die "configured hostname has no tunnel token. Run hihi remote setup <hostname> explicitly."
    fi
    ensure_hub
    if [ "$USE_CF" = 1 ]; then
        cf_on
    fi
    : > "$MANUAL_FLAG"
    print_qr
    if [ "${HIHI_DEBUG:-0}" -eq 1 ] && [ -s "$LOG_FILE" ]; then
        printf '\033[1;36mHub Logs:\033[0m\n'
        tail -n 15 "$LOG_FILE" | sed 's/^/  /'
        printf '\n'
    fi
}

cmd="" args=()
while [ $# -gt 0 ]; do
    case "$1" in
        --debug) export HIHI_DEBUG=1; shift ;;
        *) if [ -z "$cmd" ]; then cmd="$1"; else args+=("$1"); fi; shift ;;
    esac
done
[ -n "$cmd" ] || die "Usage: hihi remote <on|off|setup [host]|revoke> (run 'hihi ls' to see remote status)"

case "$cmd" in
    _ensure)
        [ "${HIHI_INTERNAL:-}" = "1" ] || die "unknown remote command '$cmd'"
        ensure_hub
        health=$(http_get "http://127.0.0.1:$PORT/_local/health") || die "hub unavailable"
        paired=$(json_get "$health" paired)
        if [ "$paired" = "1" ]; then
            ready_urls="" cfu=""
            [ "$USE_LAN" -eq 1 ] && { ip=$(get_lan_ip); ready_urls="http://$ip:$PORT · "; }
            [ "$USE_LOCAL" -eq 1 ] && ready_urls="${ready_urls}http://127.0.0.1:$PORT"
            cf_running && cfu=$(cf_get_url || true)
            [ -n "$cfu" ] && ready_urls="${ready_urls:+${ready_urls} · }${cfu}"
            printf '\033[1;35m[hihi-remote]\033[0m ready · \033[1;36m%s\033[0m  \033[2m(hihi remote on to pair another device)\033[0m\n' "${ready_urls:-http://127.0.0.1:$PORT}" >&2
        else
            print_qr >&2
        fi
        ;;
    _cleanup)
        [ "${HIHI_INTERNAL:-}" = "1" ] || die "unknown remote command '$cmd'"
        [ -f "$MANUAL_FLAG" ] && exit 0
        left=$(docker ps -q --filter "label=$owner_label" --filter "label=hihi.remote=1") || die "cannot list remote sessions"
        if [ -z "$left" ] && [ -f "$PID_FILE" ]; then stop_hub; fi
        ;;
    _status)
        [ "${HIHI_INTERNAL:-}" = "1" ] || die "unknown remote command '$cmd'"
        case "${args[0]:-}" in
            --hub-only) hub_process_running ;;
            --compact) show_status 1 ;;
            *) show_status 0 ;;
        esac
        ;;
    _start_hub)
        [ "${HIHI_INTERNAL:-}" = "1" ] || die "unknown remote command '$cmd'"
        mkdir -p "$STATE_DIR"
        if [ "$CF_QUICK" = 1 ] && [ ! -f "$CF_QUICK_FLAG" ] && { cf_running || hub_process_running; }; then
            cf_off --quiet
            if [ -f "$PID_FILE" ]; then
                pid=$(<"$PID_FILE")
                if owned_pid "$pid" "$REMOTE_DIR/hub.mjs"; then kill "$pid" 2>/dev/null || true; sleep 0.2; fi
                rm -f "$PID_FILE"
            fi
        elif [ "$CF_QUICK" != 1 ] && [ -f "$CF_QUICK_FLAG" ] && [ -n "${HIHI_CF_TOKEN:-}" ] && { cf_running || hub_process_running; }; then
            cf_off --quiet
            if [ -f "$PID_FILE" ]; then
                pid=$(<"$PID_FILE")
                if owned_pid "$pid" "$REMOTE_DIR/hub.mjs"; then kill "$pid" 2>/dev/null || true; sleep 0.2; fi
                rm -f "$PID_FILE"
            fi
        fi
        if [ "$CF_QUICK" != 1 ] && [ "$USE_CF" = 1 ] && [ -z "${HIHI_CF_TOKEN:-}" ] && [ -n "${HIHI_CF_URL:-}" ]; then
            printf '\033[1;33m[hihi]\033[0m configured hostname has no tunnel token (run \x27hihi setup remote\x27 or \x27hihi start --quick-tunnel\x27)\n' >&2
        fi
        ensure_hub
        if [ "$USE_CF" = 1 ] && { [ "$CF_QUICK" = 1 ] || [ -n "${HIHI_CF_TOKEN:-}" ] || [ -z "${HIHI_CF_URL:-}" ]; }; then
            cf_on
        fi
        : > "$MANUAL_FLAG"
        health=$(http_get "http://127.0.0.1:$PORT/_local/health" || true)
        paired=$(json_get "$health" paired)
        if [ "$paired" != "1" ]; then
            print_qr
        fi
        ;;
    _stop_hub)
        [ "${HIHI_INTERNAL:-}" = "1" ] || die "unknown remote command '$cmd'"
        rm -f "$MANUAL_FLAG"
        cf_off --quiet
        stop_api_tunnels
        if [ -f "$PID_FILE" ]; then
            pid=$(<"$PID_FILE")
            if owned_pid "$pid" "$REMOTE_DIR/hub.mjs"; then
                kill "$pid" || die "failed to stop hub"
                printf '\033[1;35m[hihi]\033[0m hub stopped (pid %s)\n\n' "$pid"
            fi
            rm -f "$PID_FILE"
        else
            printf '\033[1;35m[hihi]\033[0m hub not running\n\n'
        fi
        ;;
    on) [ "${#args[@]}" -eq 0 ] || die "unexpected argument '${args[0]}'"; remote_on ;;
    off) [ "${#args[@]}" -eq 0 ] || die "unexpected argument '${args[0]}'"; stop_hub ;;
    setup) [ "${#args[@]}" -le 1 ] || die "unexpected argument '${args[1]}'"; cf_setup "${args[0]:-}" ;;
    revoke) [ "${#args[@]}" -eq 0 ] || die "unexpected argument '${args[0]}'"; revoke_sessions ;;
    *) die "unknown remote command '$cmd'" ;;
esac
