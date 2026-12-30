#!/usr/bin/env bash
# ---
# name: smoke.sh
# description: Syntax and sandboxed smoke tests for hihi and schedule.sh.
# version: 2.6.1
# updated: 2026.12.30
# ---
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd -P)"
PASS=0

ok() { PASS=$((PASS + 1)); printf '\033[1;32m[PASS]\033[0m %s\n' "$1"; }
fail() { printf '\033[1;31m[FAIL]\033[0m %s\n' "$1" >&2; exit 1; }

# 1. Syntax checks
for f in "$ROOT_DIR/hihi" "$ROOT_DIR/hub/status.sh" "$ROOT_DIR/schedule/schedule.sh" "$ROOT_DIR/remote/remote.sh" "$ROOT_DIR/container/cli.scripts/hihi.bashrc" "$ROOT_DIR/tests/smoke.sh"; do
    bash -n "$f" || fail "bash -n $f"
done
sh -n "$ROOT_DIR/container/cli.scripts/hihi" || fail "sh -n container/cli.scripts/hihi"
sh -n "$ROOT_DIR/container/browser.scripts/entrypoint.sh" || fail "sh -n container/browser.scripts/entrypoint.sh"
node --check "$ROOT_DIR/container/cli.scripts/hihi-cdp" || fail "node --check container/cli.scripts/hihi-cdp"
node --check "$ROOT_DIR/container/cli.scripts/hihi-schedule" || fail "node --check container/cli.scripts/hihi-schedule"
for f in "$ROOT_DIR/remote/"*.mjs "$ROOT_DIR/remote/"*.js "$ROOT_DIR/hub/"*.mjs; do
    node --check "$f" || fail "node --check $f"
done
awk '/^#!\/bin\/sh/{p=1} /^HIHI_EOF$/{p=0} p' "$ROOT_DIR/container/vpn.Dockerfile" | sh -n
ok "syntax checks (bash, sh, node, gateway)"

node --test "$ROOT_DIR/tests/remote-ui.test.mjs" "$ROOT_DIR/tests/remote-voice.test.mjs" "$ROOT_DIR/tests/remote-schedules.test.mjs" || fail "offline Remote chat, voice and schedules"
ok "Remote chat, paired voice and schedules (mock browser, Docker, Pi, Gemini and crontab)"

node --test "$ROOT_DIR/tests/apps.test.mjs" || fail "App Completion API"
ok "App Completion API (/v1/), credential isolation, restricted Pi and workspace dev (offline)"

# 2. CLI help check
env -u HIHI_CONTAINER "$ROOT_DIR/hihi" help >/dev/null || fail "hihi help"
"$ROOT_DIR/schedule/schedule.sh" --help >/dev/null || fail "schedule.sh --help"
ok "help commands"

# 3. Sandboxed schedule.sh lifecycle test
TMP=$(mktemp -d "$ROOT_DIR/tests/.tmp.XXXXXX")
trap 'rm -rf "$TMP"' EXIT
trap 'exit 1' INT TERM
mkdir -p "$TMP/bin" "$TMP/cfg" "$TMP/state" "$TMP/proj" "$TMP/home"
export HOME="$TMP/home"
cat > "$TMP/bin/uname" <<'EOF'
#!/usr/bin/env bash
echo Linux
EOF

cat > "$TMP/bin/crontab" <<'EOF'
#!/usr/bin/env bash
if [ "${1:-}" = "-l" ]; then
    if [ "${READ_FAIL:-0}" = 1 ]; then echo 'permission denied' >&2; exit 1; fi
    if [ -f "$HIHI_TEST_CRON" ]; then cat "$HIHI_TEST_CRON"; else echo 'no crontab for test' >&2; exit 1; fi
    exit 0
fi
[ "${WRITE_FAIL:-0}" = 0 ] || exit 1
cat "$1" > "$HIHI_TEST_CRON"
EOF
cat > "$TMP/bin/launchctl" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
cat > "$TMP/bin/hihi" <<'EOF'
#!/usr/bin/env bash
[ "${HIHI_SCHEDULE_RUN:-0}" = 1 ] || exit 7
turns="${MOCK_TURNS:-2}"
if [ "$turns" -ge 1 ]; then
    printf '%s\n' '[pi:debug 00:00] turn 1 · waiting for model' '[agent 00:01] Research · mock-progress · 2/3' >&2
fi
if [ "${TOOL_ERROR:-0}" = 1 ]; then printf '[pi 00:01] warning: read failed (2ms)\n' >&2; fi
if [ "$turns" -ge 2 ]; then
    printf '%s\n' '[pi:debug 00:02] turn 2 · waiting for model' >&2
fi
printf '%s\n' '[pi:debug 00:03] agent finished' >&2
printf 'mock-output:%s\n' "$*"
exit "${JOB_EXIT:-0}"
EOF
chmod +x "$TMP/bin/"*

export HIHI_TEST_CRON="$TMP/crontab.txt"
export PATH="$TMP/bin:$PATH"
export HIHI_CFG_DIR="$TMP/cfg"
export HIHI_STATE_DIR="$TMP/state"
export HIHI_BIN="$TMP/bin/hihi"

(
    cd "$TMP/proj"
    if "$ROOT_DIR/schedule/schedule.sh" daily ./missing.md >/dev/null 2>&1; then
        fail "expected missing ./missing.md to fail"
    fi
    "$ROOT_DIR/schedule/schedule.sh" "30 9 * * *" "say hello" --name smoke --model radius/gemini-4-hydrogen --out "./out-%Y%m%d.txt" --notify >/dev/null
    ls_out=$("$ROOT_DIR/schedule/schedule.sh" ls)
    case "$ls_out" in *smoke*"[model: radius/gemini-4-hydrogen]"*"[out:"*) ;; *) fail "ls output mismatch: $ls_out" ;; esac
    sched="$ROOT_DIR/schedule/schedule.sh"
    printf '%s\n' '[pi +0s] turn 1 · waiting for model' '[pi +1s] read failed (3ms)' '[pi +2s] read finished (1ms)' >"$TMP/state/schedules/smoke.log"
    [ "$("$sched" logs smoke)" = '[pi +1s] read failed (3ms)' ] || fail 'unexpected legacy log filtering'
    TOOL_ERROR=1 "$sched" run smoke >"$TMP/stdout" 2>"$TMP/progress"
    [ ! -s "$TMP/stdout" ] || fail 'unexpected stdout with --out'
    grep -q 'mock-progress · 2/3' "$TMP/progress" || fail 'missing live progress'
    grep -q 'warning: read failed' "$TMP/progress" || fail 'hidden tool failure'
    grep -q 'success (exit 0).*2 turns · 1 tool error' "$TMP/progress" || fail 'wrong run summary'
    if grep -q 'pi:debug' "$TMP/progress"; then fail 'verbose default progress'; fi
    "$sched" logs smoke -n 5 >"$TMP/normal"
    grep -q 'warning: read failed' "$TMP/normal" || fail 'debug lines displaced visible history'
    if grep -q 'pi:debug' "$TMP/normal"; then fail 'verbose default logs'; fi
    "$sched" logs smoke --debug >"$TMP/debug"
    grep -q 'turn 2 · waiting' "$TMP/debug" || fail 'missing details from normal run'
    grep -Fq '[pi +2s] read finished' "$TMP/debug" || fail 'lost old log details'
    "$sched" logs smoke -n 0 >"$TMP/empty"
    [ ! -s "$TMP/empty" ] || fail 'unexpected history with -n 0'
    "$sched" run smoke --debug >"$TMP/stdout" 2>"$TMP/progress"
    grep -q 'turn 1 · waiting' "$TMP/progress" || fail 'missing live debug events'
    grep -q '2 turns ===' "$TMP/progress" || fail 'summary counted a previous run'
    MOCK_TURNS=1 "$sched" run smoke >"$TMP/stdout" 2>"$TMP/progress"
    grep -q 'success (exit 0) .* 1 turn ===' "$TMP/progress" || fail 'wrong singular turn summary'
    MOCK_TURNS=0 "$sched" run smoke >"$TMP/stdout" 2>"$TMP/progress"
    if grep -q 'turn' "$TMP/progress"; then fail 'unexpected turn count for 0 turns'; fi
    if "$sched" run smoke --unknown >/dev/null 2>&1; then fail 'ran task with unknown option'; fi
    today_file="$TMP/proj/out-$(date +%Y%m%d).txt"
    [ -s "$today_file" ] || fail "missing dated output file: $today_file"
    grep -q "mock-output:" "$today_file" || fail "unexpected output content"
    if grep -Eq 'mock-progress|pi:debug|--debug' "$today_file"; then fail 'progress or flag leaked into report'; fi
    "$sched" weekly "other prompt" --name smoke-old >/dev/null
    printf '%s\n' '0 0 * * * unrelated # hihi-schedule:smoke' >> "$HIHI_TEST_CRON"
    cp "$HIHI_TEST_CRON" "$TMP/before"
    for bad in '7m' '0 0 * * */0'; do
        if "$sched" "$bad" changed --name smoke >/dev/null 2>&1; then fail "accepted $bad"; fi
    done
    if READ_FAIL=1 "$sched" daily changed --name smoke >/dev/null 2>&1; then fail 'ignored read error'; fi
    if WRITE_FAIL=1 "$sched" daily changed --name smoke >/dev/null 2>&1; then fail 'ignored write error'; fi
    cmp "$TMP/before" "$HIHI_TEST_CRON" || fail 'crontab changed on failure'
    grep -qx 'say hello' "$TMP/proj/.hihi/schedule/smoke.md" || fail 'prompt replaced'
    grep -q "^PROMPT_FILE=$TMP/proj/.hihi/schedule/smoke.md$" "$TMP/cfg/schedules/smoke.conf" || fail 'default prompt path mismatch'
    grep -q '^SCHEDULE=30 9 ' "$TMP/cfg/schedules/smoke.conf" || fail 'schedule replaced'
    printf 'previous\n' > "$today_file"
    if JOB_EXIT=9 "$sched" run smoke >/dev/null 2>&1; then fail 'ignored failed task'; fi
    grep -qx 'previous' "$today_file" || fail 'overwrote good output'
    grep -qx 'LAST_EXIT=9' "$TMP/state/schedules/smoke.last" || fail 'wrong task exit'
    "$sched" hourly test --name bad --out "$TMP/proj" >/dev/null
    if "$sched" run bad >/dev/null 2>&1; then fail 'output directory accepted'; fi
    grep -q '^LAST_EXIT=[1-9]' "$TMP/state/schedules/bad.last" || fail 'missing output failure'
    mkdir "$TMP/state/schedules/smoke.lock"
    printf '%s\n' "$$" > "$TMP/state/schedules/smoke.lock/pid"
    ls_out=$("$sched" ls)
    case "$ls_out" in *running*) fail 'edit lock shown as running' ;; *failed*) ;; *) fail 'missing failed status' ;; esac
    printf '%s %s\n' "$$" "$(date +%s)" > "$TMP/state/schedules/smoke.lock/run"
    ls_out=$("$sched" ls)
    case "$ls_out" in *running*elapsed*'last log'*) ;; *) fail 'missing live task status' ;; esac
    if "$sched" rm smoke >/dev/null 2>&1; then fail 'removed running task'; fi
    rm -r "$TMP/state/schedules/smoke.lock"
    "$sched" rm smoke >/dev/null
    grep -q 'hihi-schedule:smoke-old$' "$HIHI_TEST_CRON" || fail 'prefix collision'
    grep -q 'unrelated' "$HIHI_TEST_CRON" || fail 'removed unrelated job'
    [ ! -f "$TMP/cfg/schedules/smoke.conf" ] || fail "config not removed"
)
ok "scheduler lifecycle, live progress, exact IDs, registration rollback, busy locks and atomic output"

# No daemon: a denied build must not replace the launcher or a live agent tree.
cat > "$TMP/bin/docker" <<'EOF'
#!/usr/bin/env bash
case "$1 $2" in
    "image inspect")
        if [ "${!#}" = hihi-cli:latest ] && [ -n "${TEST_NPM_CACHE:-}" ]; then
            if [ "$4" = '{{.Id}}' ]; then printf 'sha256:%064d\n' 1
            else printf 'sha256:%064d|%s|%064d|%s\n' 1 "$HIHI_OWNER" 1 "$TEST_NPM_CACHE"; fi
        else
            exit 1
        fi ;;
    "build "*)
        : > "$HOME/build-attempt"
        printf '%s\n' "$@" > "$HOME/build-args"
        ctx=${!#}
        if [ -s "$ctx/cli.Dockerfile" ] && [ -s "$ctx/app-cli.mjs" ]; then
            HIHI_CONTAINER=fixture node "$ctx/app-cli.mjs" help >"$HOME/api-help"
        fi
        exit 1 ;;
    *) : > "$HOME/unexpected-docker"; exit 2 ;;
esac
EOF
chmod +x "$TMP/bin/docker"
(
    unset HIHI_CONTAINER XDG_DATA_HOME XDG_CONFIG_HOME XDG_STATE_HOME
    cd "$TMP/proj"
    "$ROOT_DIR/hihi" schedule help >/dev/null
    printf 'keep\n' > "$HOME/.local/share/hihi/agents/sentinel"
    printf '# custom\n[hihi]\nHIHI_VPN = 0\n' > "$HOME/.config/hihi/hihi.conf"
    # Old templates shipped a [run] placeholder. Only actual project commands must block a build.
    mkdir -p .hihi
    printf '[run]\n# example\nexit 73\n' > .hihi/packages.conf
    if "$ROOT_DIR/hihi" pi </dev/null >/dev/null 2>"$TMP/error"; then fail 'accepted project build command'; fi
    [ ! -f "$HOME/build-attempt" ] && [ ! -f "$HOME/unexpected-docker" ] || fail 'project command reached Docker'
    grep -Fq '.hihi/packages.conf:3:' "$TMP/error" || fail 'missing project command location'
    # A global update must ignore that project file, even when invalid.
    if "$ROOT_DIR/hihi" update </dev/null >/dev/null 2>&1; then fail 'ignored build failure'; fi
    [ -f "$HOME/build-attempt" ] && [ ! -f "$HOME/unexpected-docker" ] || fail 'unexpected daemon operation'
    grep -qx keep "$HOME/.local/share/hihi/agents/sentinel" || fail 'lost installed assets'
    grep -qx '# custom' "$HOME/.config/hihi/hihi.conf" || fail 'lost user configuration'
    "$HOME/.local/bin/hihi" help >/dev/null
    "$HOME/.local/bin/hihi" api help | grep -F 'OpenAI /v1/' >/dev/null || fail 'installed API CLI missing'
    # Installed launcher must also stage updates directly from ~/.local/share/hihi without source_dir.
    rm -f "$HOME/build-attempt" "$HOME/.local/state/hihi/source_dir"
    if "$HOME/.local/bin/hihi" update </dev/null >/dev/null 2>&1; then fail 'ignored self-contained update build failure'; fi
    [ -f "$HOME/build-attempt" ] && [ ! -f "$HOME/unexpected-docker" ] || fail 'self-contained update did not reach Docker build'
    grep -qx keep "$HOME/.local/share/hihi/agents/sentinel" || fail 'lost installed assets after self-contained rollback'
    printf '[run]\r\n  # example\r\n\r\n[apt]\r\njq\r\n' > .hihi/packages.conf
    rm -f "$HOME/build-attempt"
    if "$ROOT_DIR/hihi" pi </dev/null >/dev/null 2>"$TMP/error"; then fail 'ignored launch build failure'; fi
    [ -f "$HOME/build-attempt" ] || fail 'empty project [run] blocked launch'
    grep -Fq 'building hihi-cli:latest' "$TMP/error" || fail 'workspace replaced shared base'
    grep -Eq '^PKG_BUST=hihi-[0-9]+-[0-9]+-[0-9]+$' "$HOME/build-args" || fail 'shared CLI reused the legacy npm cache key'
    # A changed input must rebuild using the generation from the refreshed image.
    if TEST_NPM_CACHE=hihi-123-45-6 HIHI_AUTO_BUILD=1 "$ROOT_DIR/hihi" pi </dev/null >/dev/null 2>"$TMP/error"; then
        fail 'ignored shared rebuild failure'
    fi
    grep -Fxq 'PKG_BUST=hihi-123-45-6' "$HOME/build-args" || fail 'normal rebuild dropped refreshed npm cache key'
    grep -Fxq 'hihi.npm-cache=hihi-123-45-6' "$HOME/build-args" || fail 'normal rebuild did not carry the generation forward'
    if grep -q '^CACHE_SCOPE=project-' "$HOME/build-args"; then fail 'wrong shared cache scope'; fi
    project_scope() {
        if TEST_NPM_CACHE=hihi-123-45-6 HIHI_AUTO_BUILD=0 "$ROOT_DIR/hihi" pi </dev/null >/dev/null 2>"$TMP/error"; then
            fail 'ignored project build failure'
        fi
        grep -E '^CACHE_SCOPE=project-[0-9a-f]{64}$' "$HOME/build-args" || fail 'missing project cache scope'
    }
    scope=$(project_scope)
    printf 'tree\n' >> .hihi/packages.conf
    edited=$(project_scope)
    [ "$scope" = "$edited" ] || fail 'package edit lost download cache'
    mkdir -p "$TMP/other/.hihi"
    cp .hihi/packages.conf "$TMP/other/.hihi/"
    other=$(cd "$TMP/other" && project_scope)
    [ "$scope" != "$other" ] || fail 'workspaces shared writable download caches'
)
ok "project build command checks, failed update recovery and shared npm cache reuse"

# The shared CLI image supplies the App tools. No App mount, credentials or server at launch.
grep -F 'OpenAI /v1/' "$HOME/api-help" >/dev/null || fail 'API help missing from CLI build'
grep -F 'COPY --chmod=0444 sandbox.mjs app.mjs app-cli.mjs /opt/hihi/app/' "$HOME/.local/share/hihi/container/cli.Dockerfile" >/dev/null || fail 'App tooling missing from CLI image'
grep -F 'RUN chmod 0755 /opt/hihi /opt/hihi/app' "$HOME/.local/share/hihi/container/cli.Dockerfile" >/dev/null || fail 'App directory permissions missing from CLI image'
cat > "$TMP/bin/docker" <<'EOF'
#!/usr/bin/env bash
case "$1" in
    image) printf 'sha256:%064d\n' 1 ;;
    ps) exit 0 ;;
    run)
        case "$*" in *:/opt/hihi/app*|*docker.sock*|*HIHI_APP_KEY_FILE*) exit 4 ;; esac
        case "${!#}" in
            --input-type=module)
                case "$*" in *:/opt/agy-install*) ;; *) exit 5 ;; esac
                cmp - "$HOME/.local/share/hihi/hub/agy-install.mjs" || exit 6
                : > "$HOME/agy-checked" ;;
            pi) exit 0 ;;
            *) exit 7 ;;
        esac ;;
    *) exit 2 ;;
esac
EOF
(
    unset HIHI_CONTAINER XDG_DATA_HOME XDG_CONFIG_HOME XDG_STATE_HOME
    mkdir "$TMP/new-project"
    cd "$TMP/new-project"
    HIHI_CLI_IMAGE=fixture "$HOME/.local/bin/hihi" pi </dev/null
    [ ! -e "$HOME/.local/state/hihi/apps" ] || fail 'unexpected App state at launch'
    HIHI_CLI_IMAGE=fixture "$HOME/.local/bin/hihi" install agy </dev/null
    [ -f "$HOME/agy-checked" ] || fail 'agy installer not supplied to Docker'
)
ok "CLI image includes the App tools without a per-project App mount (mock Docker)"

# A second inventory may reveal older sessions, but cannot authorize any probe.
cat > "$TMP/bin/docker" <<'EOF'
#!/usr/bin/env bash
if [ "$1" != ps ]; then printf '%s %s\n' "$1" "$2" >> "$HOME/probes"; exit 0; fi
case "$*" in
    *label=com.docker.compose.project=hihi*)
        printf 'aaaaaaaaaaaa\thihi-cli-12345\tUp 2 minutes\t%s\n' "$HIHI_OWNER"
        printf 'bbbbbbbbbbbb\thihi-cli-23456\tUp 2 days\t\ncccccccccccc\thihi-gw-23456\tUp 2 days\t\n'
        printf 'dddddddddddd\thihi-cli-34567\tUp 1 day\tother\n'
        printf 'eeeeeeeeeeee\thihi-cf\tUp 1 day\t\n' ;;
    *hihi.tunnel=1*|*hihi.remote=1*) ;;
    *"label=hihi.owner=$HIHI_OWNER"*)
        printf 'hihi-cli-12345\t%064d\tUp 2 minutes\t0\t/workspace\n' 1
        printf 'hihi-browser-12345\t%064d\tUp 2 minutes\t0\t/workspace\n' 3
        printf 'hihi-gw-12345\t%064d\tUp 2 minutes\t0\t/workspace\n' 2 ;;
    *) exit 2 ;;
esac
EOF
(
    unset HIHI_CONTAINER XDG_DATA_HOME XDG_CONFIG_HOME XDG_STATE_HOME
    cd "$TMP/proj"
    listing=$(COLUMNS=120 "$HOME/.local/bin/hihi" ls)
    case "$listing" in
        *'12345'*'/workspace'*'cli, br, gw (2m)'*'read-only'*hihi-cli-23456*'no owner label'*hihi-gw-23456*hihi-cli-34567*'other owner'*) ;;
        *) fail 'missing managed or unowned containers in compact ls' ;;
    esac
    case "$listing" in *hihi-cf*|*aaaaaaaaaaaa*) fail 'unrelated or duplicate container' ;; esac
    [ "$(<"$HOME/probes")" = "$(printf 'exec %064d' 1)" ] || fail 'expected only the managed CLI ID to be probed'

    listing_narrow=$(COLUMNS=60 "$HOME/.local/bin/hihi" ls)
    case "$listing_narrow" in
        *'12345'*'/workspace'*'cli, br, gw (2m)'*) ;;
        *) fail 'missing pair in narrow ls' ;;
    esac

    listing_v=$("$HOME/.local/bin/hihi" ls -v)
    case "$listing_v" in
        *'Running pair 12345'*'hihi-browser-12345'*'read-only'*hihi-cli-23456*'no owner label'*hihi-gw-23456*hihi-cli-34567*'other owner'*) ;;
        *) fail 'missing managed or unowned containers in verbose ls' ;;
    esac
)
ok "read-only container visibility and owner-scoped VPN probes"

# Verify internal container _fetch handler is recognized (not Usage error).
fetch_out=$(HIHI_INTERNAL=1 sh "$ROOT_DIR/container/cli.scripts/hihi" _fetch 2>&1 || true)
case "$fetch_out" in *Usage:*) fail "container hihi _fetch rejected: $fetch_out" ;; esac

printf '\n\033[1;32mAll %d smoke tests passed.\033[0m\n' "$PASS"
