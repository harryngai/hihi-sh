#!/bin/sh
# ---
# name: entrypoint.sh
# description: Browser container entrypoint supporting headless CDP and disposable noVNC modes.
# version: 1.23.0
# updated: 2026.12.25
# ---
set -eu

mode="${1:-headless}"
if [ $# -gt 0 ]; then
    shift
fi

case "$mode" in
    headless)
        mkdir -p /tmp/chrome-headless
        exec chromium \
            --headless=new \
            --no-sandbox \
            --disable-gpu \
            --disable-dev-shm-usage \
            --disable-background-networking \
            --disable-default-apps \
            --no-first-run \
            --remote-debugging-address=127.0.0.1 \
            --remote-debugging-port=9222 \
            --user-data-dir=/tmp/chrome-headless \
            "$@"
        ;;
    disposable)
        mkdir -p /tmp/chrome-profile /tmp/Downloads /tmp/.X11-unix /tmp/.config/openbox
        export XDG_DOWNLOAD_DIR=/tmp/Downloads
        chmod 1777 /tmp/.X11-unix 2>/dev/null || true
        cat <<'OB_EOF' > /tmp/.config/openbox/rc.xml
<?xml version="1.0" encoding="UTF-8"?>
<openbox_config xmlns="http://openbox.org/3.4/rc">
  <applications>
    <application class="*">
      <decor>no</decor>
      <maximized>true</maximized>
    </application>
  </applications>
</openbox_config>
OB_EOF
        vnc_pid="" wm_pid="" ws_pid="" clip_pid=""
        cleanup() {
            set +e
            [ -n "$clip_pid" ] && kill "$clip_pid" 2>/dev/null || true
            [ -n "$ws_pid" ] && kill "$ws_pid" 2>/dev/null || true
            [ -n "$wm_pid" ] && kill "$wm_pid" 2>/dev/null || true
            [ -n "$vnc_pid" ] && kill "$vnc_pid" 2>/dev/null || true
            wait 2>/dev/null || true
        }
        trap cleanup EXIT INT TERM HUP

        clip_flag=0
        [ "${HIHI_BROWSER_CLIPBOARD:-0}" = "1" ] && clip_flag=1

        Xvnc :1 \
            -geometry "${HIHI_BROWSER_GEOMETRY:-1440x900}" \
            -depth 24 \
            -rfbport 5901 \
            -localhost \
            -SecurityTypes None \
            -AlwaysShared \
            -AcceptCutText="$clip_flag" \
            -SendCutText="$clip_flag" \
            >/tmp/xvnc.log 2>&1 &
        vnc_pid=$!

        i=0
        while [ ! -S /tmp/.X11-unix/X1 ]; do
            i=$((i + 1))
            if [ "$i" -ge 50 ] || ! kill -0 "$vnc_pid" 2>/dev/null; then
                cat /tmp/xvnc.log >&2 || true
                exit 1
            fi
            sleep 0.1
        done

        export DISPLAY=:1
        openbox >/tmp/openbox.log 2>&1 &
        wm_pid=$!

        if [ "$clip_flag" = "1" ] && command -v vncconfig >/dev/null 2>&1; then
            vncconfig -nowin >/tmp/vncconfig.log 2>&1 &
            clip_pid=$!
        fi

        websockify --web=/usr/share/novnc 0.0.0.0:6080 127.0.0.1:5901 >/tmp/websockify.log 2>&1 &
        ws_pid=$!

        chromium \
            --no-sandbox \
            --disable-dev-shm-usage \
            --no-first-run \
            --no-default-browser-check \
            --disable-background-networking \
            --incognito \
            --start-maximized \
            --user-data-dir=/tmp/chrome-profile \
            "$@"
        ;;
    *)
        printf 'browser-entrypoint: unknown mode %s\n' "$mode" >&2
        exit 1
        ;;
esac
