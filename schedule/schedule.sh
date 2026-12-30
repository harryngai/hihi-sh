#!/usr/bin/env bash
# ---
# name: schedule.sh
# description: Host-side scheduler for hihi (launchd on macOS, cron on Linux).
# version: 1.26.0
# updated: 2026.12.30
# ---
set -euo pipefail
umask 077

CFG_DIR="${HIHI_CFG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/hihi}"
STATE_DIR="${HIHI_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/hihi}"
SCHED_CFG_DIR="$CFG_DIR/schedules"
SCHED_STATE_DIR="$STATE_DIR/schedules"
HIHI_BIN="${HIHI_BIN:-$HOME/.local/bin/hihi}"
HIHI_VPN_OPT="${HIHI_VPN_OPT:-}"
HIHI_DEBUG="${HIHI_DEBUG:-0}"
PLIST_DIR="$HOME/Library/LaunchAgents"
PLIST_PREFIX="sh.hihi.schedule."

die() { printf '\033[1;31m[hihi]\033[0m %s\n\n' "$1" >&2; exit 1; }

# Serialize crontab edits separately from per-task locks. Never steal an
# initializing lock. Only recover a dead PID while holding a reclaim guard.
writer="" task_lock="" work="" output_tmp="" plist_tmp="" rollback="" rollback_prompt=""
cleanup() {
    local rc=$? path keep=0
    trap - EXIT
    set +e
    for path in "$rollback" "$rollback_prompt"; do
        [ -n "$path" ] || continue
        if [ -f "$work/${path##*/}" ]; then
            mv -f "$work/${path##*/}" "$path" || keep=1
        else
            rm -f "$path"
        fi
    done
    [ -z "$output_tmp" ] || rm -f "$output_tmp"
    [ -z "$plist_tmp" ] || rm -f "$plist_tmp"
    if [ "$keep" = 1 ]; then printf 'Recover previous files from %s\n' "$work" >&2
    elif [ -n "$work" ]; then rm -rf "$work"; fi
    for path in "$task_lock" "$writer"; do
        [ -z "$path" ] || { rm -f "$path/pid" "$path/last" "$path/run"; rmdir "$path"; }
    done
    exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

acquire() {
    local dir="$1" pid=""
    mkdir -p "$SCHED_STATE_DIR"
    if ! mkdir "$dir" 2>/dev/null; then
        [ -f "$dir/pid" ] && IFS= read -r pid < "$dir/pid" || return 1
        [[ "$pid" =~ ^[1-9][0-9]*$ ]] && ! kill -0 "$pid" 2>/dev/null || return 1
        mkdir "$dir/reclaim" 2>/dev/null || return 1
        if [ "$(<"$dir/pid")" != "$pid" ]; then rmdir "$dir/reclaim"; return 1; fi
        rm -f "$dir/pid" "$dir/last" "$dir/run" && rmdir "$dir/reclaim" "$dir" && mkdir "$dir" || return 1
    fi
    printf '%s\n' "$$" > "$dir/pid"
}

lock_task() {
    local dir="$SCHED_STATE_DIR/$1.lock"
    acquire "$dir" || die "schedule '$1' busy (already running or being updated)"
    task_lock="$dir"
}

begin_edit() {
    acquire "$SCHED_STATE_DIR/.writer.lock" || die "another schedule edit is in progress"
    writer="$SCHED_STATE_DIR/.writer.lock"
    mkdir -p "$SCHED_CFG_DIR"
    chmod 700 "$SCHED_CFG_DIR" "$SCHED_STATE_DIR"
    work=$(mktemp -d "$SCHED_CFG_DIR/.edit.XXXXXXXX")
}

short_path() {
    case "$1" in
        "$HOME") printf '~\n' ;;
        "$HOME"/*) printf '~/%s\n' "${1#"$HOME"/}" ;;
        *) printf '%s\n' "$1" ;;
    esac
}

expand_tilde() {
    case "$1" in
        "~") printf '%s\n' "$HOME" ;;
        "~/"*) printf '%s/%s\n' "$HOME" "${1#\~/}" ;;
        *) printf '%s\n' "$1" ;;
    esac
}

detect_os() {
    case "$(uname -s)" in
        Darwin) printf 'macos\n' ;;
        Linux) printf 'linux\n' ;;
        *) die "unsupported OS for schedule: $(uname -s)" ;;
    esac
}

usage() {
    printf '\033[1;35mhihi schedule\033[0m  host-native scheduled pi tasks (launchd / cron)\n\n'
    printf '\033[1;36mUsage:\033[0m\n'
    printf '  \033[1;32m%-13s\033[0m %-33s %s\n' "hihi schedule" '<schedule> <file|"prompt"> [opts]' "Add a scheduled task"
    printf '  \033[1;32m%-17s\033[0m %-29s %s\n' "hihi schedule add" '<schedule> <file|"prompt">' "Same as above"
    printf '  \033[1;32m%-16s\033[0m %-30s %s\n' "hihi schedule ls" "" "Show registration, running time and last result"
    printf '  \033[1;32m%-17s\033[0m %-29s %s\n' "hihi schedule run" "<id> [--debug]" "Run now and show progress"
    printf '  \033[1;32m%-18s\033[0m %-28s %s\n' "hihi schedule logs" "<id> [-n N] [-f] [--debug]" "Show or follow progress without running the task"
    printf '  \033[1;32m%-16s\033[0m %-30s %s\n' "hihi schedule rm" "<id>" "Remove a scheduled task"
    printf '  \033[1;32m%-17s\033[0m %-29s %s\n' "hihi schedule pause" "<id>" "Pause OS registration without deleting"
    printf '  \033[1;32m%-18s\033[0m %-28s %s\n' "hihi schedule resume" "<id>" "Re-enable a paused schedule"
    printf '  \033[1;32m%-18s\033[0m %-28s %s\n\n' "hihi schedule sync" "" "Re-register all saved schedules"
    printf '\033[1;36mSchedule formats:\033[0m\n'
    printf '  %-47s %s\n' "hourly | daily | weekly" "Every hour (:00), midnight (00:00), or Sun 00:00"
    printf '  %-47s %s\n' "<N>m | <N>h" "Linux: divide 60 min or 24 h exactly. macOS: elapsed time"
    printf '  %-47s %s\n\n' '"M H dom mon dow"' "Cron: Min Hour Day Month Weekday (0-6 = Sun-Sat)"
    printf '\033[1;36mOptions (for add):\033[0m\n'
    printf '  %-47s %s\n' "--name <id>" "Custom task ID"
    printf '  %-47s %s\n' "--model <pattern>" "Pass --model to pi"
    printf '  %-47s %s\n' "--thinking <level>" "Pass --thinking to pi (off|minimal|low|medium|high|xhigh|max)"
    printf '  %-47s %s\n' "--out <file>" "Write output to file (supports %Y%m%d; default: screen on run)"
    printf '  %-47s %s\n' "--notify" "Desktop notification on background completion/failure"
    printf '  (Also respects global hihi --path <dir> and --vpn on|off)\n\n'
    printf '\033[1;36mProgress (run / logs):\033[0m\n'
    printf '  %-47s %s\n' "--debug" "Include model turns, tool names and timings"
    printf '  %-47s %s\n\n' "-n N, -f | --follow (logs only)" "Last N visible lines (default 80), follow new entries"
    printf '\033[1;36mExamples:\033[0m\n'
    printf '  \033[1;32m%-13s\033[0m %-33s %s\n' "hihi schedule" "daily ./prompt.md" "Run every day at 00:00"
    printf '  \033[1;32m%-13s\033[0m %-33s %s\n' "hihi schedule" 'daily "check git status"' "Run inline prompt every day at 00:00"
    printf '  \033[1;32m%-13s\033[0m %-33s %s\n' "hihi schedule" "30m ./prompt.md --name check" "Run every 30 min as 'check'"
    printf '  \033[1;32m%-13s\033[0m %-33s %s\n' "hihi schedule" '"30 9 * * *" ./prompt.md' "Run every day at 09:30"
    printf '  \033[1;32m%-13s\033[0m %-33s %s\n' "hihi schedule" '"0 9,21 * * *" ./prompt.md' "Run daily at 09:00 and 21:00"
    printf '  \033[1;32m%-13s\033[0m %-33s %s\n' "hihi schedule" '"15 8 1 * *" ./prompt.md' "Run on the 1st of month at 08:15"
    printf '  hihi schedule "0 9 * * 1-5" ./report.md --name digest --out "./reports/%%Y%%m%%d.md"\n\n'
    printf '\033[1;36mPaths:\033[0m\n'
    printf '  \033[2m%-47s\033[0m %s\n' "~/.config/hihi/schedules/" "Saved schedule configs (kept on uninstall)"
    printf '  \033[2m%-47s\033[0m %s\n\n' "~/.local/state/hihi/schedules/" "Logs, locks, and last-run state"
}

sanitize_id() {
    printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9_-]/-/g; s/--*/-/g; s/^-//; s/-$//'
}

validate_id() {
    case "$1" in
        ""|*[^a-zA-Z0-9_-]*) die "invalid schedule id '$1' (use letters, digits, '-' or '_')" ;;
    esac
}

# Normalize schedule string. Outputs:
#   type<TAB>normalized<TAB>interval_sec_or_empty
parse_schedule() {
    local raw="$1" norm="" sec=""
    raw="${raw%$'\r'}"
    case "$raw" in
        hourly|@hourly) printf 'cron\t0 * * * *\t\n'; return 0 ;;
        daily|@daily)   printf 'cron\t0 0 * * *\t\n'; return 0 ;;
        weekly|@weekly) printf 'cron\t0 0 * * 0\t\n'; return 0 ;;
    esac
    if [[ "$raw" =~ ^([0-9]+)([mhMH])$ ]]; then
        local n="${BASH_REMATCH[1]}" u="${BASH_REMATCH[2]}"
        [ "${#n}" -le 8 ] || die "interval too large"
        n=$((10#$n))
        [ "$n" -gt 0 ] && [ "$n" -le 596523 ] || die "interval out of range: '$raw'"
        case "$u" in
            m|M) sec=$((n * 60)); norm="${n}m" ;;
            h|H) sec=$((n * 3600)); norm="${n}h" ;;
        esac
        printf 'interval\t%s\t%s\n' "$norm" "$sec"
        return 0
    fi
    # 5-field cron expression
    [[ "$raw" != *$'\n'* && "$raw" != *$'\r'* ]] || die "expected a single schedule line"
    CRON_EXPR="$raw" awk '
    BEGIN { expr=ENVIRON["CRON_EXPR"] }
    BEGIN {
        n = split(expr, f, /[[:space:]]+/)
        # trim leading/trailing empty
        cnt = 0
        for (i = 1; i <= n; i++) if (f[i] != "") fields[++cnt] = f[i]
        if (cnt != 5) exit 1
        mins[1]=0; maxs[1]=59
        mins[2]=0; maxs[2]=23
        mins[3]=1; maxs[3]=31
        mins[4]=1; maxs[4]=12
        mins[5]=0; maxs[5]=7
        for (i = 1; i <= 5; i++) {
            if (!valid_field(fields[i], mins[i], maxs[i])) exit 1
        }
        printf "cron\t%s %s %s %s %s\t\n", fields[1], fields[2], fields[3], fields[4], fields[5]
    }
    function valid_field(s, lo, hi,    parts, np, j, p, step, rng, a, b) {
        if (s == "*") return 1
        np = split(s, parts, ",")
        for (j = 1; j <= np; j++) {
            p = parts[j]
            if (p == "") return 0
            step = 1
            if (index(p, "/") > 0) {
                if (split(p, rng, "/") != 2 || rng[2] !~ /^[0-9]+$/ || rng[2]+0 <= 0) return 0
                p = rng[1]
            }
            if (p == "*") continue
            if (index(p, "-") > 0) {
                if (split(p, rng, "-") != 2 || rng[1] !~ /^[0-9]+$/ || rng[2] !~ /^[0-9]+$/) return 0
                a = rng[1]+0; b = rng[2]+0
                if (a < lo || b > hi || a > b) return 0
            } else {
                if (p !~ /^[0-9]+$/ || index(parts[j], "/")) return 0
                a = p+0
                if (a < lo || a > hi) return 0
            }
        }
        return 1
    }' || die "invalid schedule '$raw' (expected hourly|daily|weekly, <N>m|<N>h, or 5-field cron)"
}

# Read config file safely into SCHED_* variables
read_sched_conf() {
    local f="$1" k="" v=""
    SCHED_ID="" SCHED_SCHEDULE="" SCHED_PROJECT="" SCHED_PROMPT=""
    SCHED_VPN="" SCHED_MODEL="" SCHED_THINKING="" SCHED_OUT="" SCHED_NOTIFY="0" SCHED_ENABLED="1" SCHED_CREATED=""
    [ -r "$f" ] || return 1
    while IFS='=' read -r k v || [ -n "$k" ]; do
        v="${v%$'\r'}"
        case "$k" in
            ID) SCHED_ID="$v" ;;
            SCHEDULE) SCHED_SCHEDULE="$v" ;;
            PROJECT_DIR) SCHED_PROJECT="$v" ;;
            PROMPT_FILE) SCHED_PROMPT="$v" ;;
            VPN) SCHED_VPN="$v" ;;
            MODEL) SCHED_MODEL="$v" ;;
            THINKING) SCHED_THINKING="$v" ;;
            OUT) SCHED_OUT="$v" ;;
            NOTIFY) SCHED_NOTIFY="$v" ;;
            ENABLED) SCHED_ENABLED="$v" ;;
            CREATED) SCHED_CREATED="$v" ;;
        esac
    done < "$f"
    validate_id "$SCHED_ID"
    [ "$f" = "$SCHED_CFG_DIR/$SCHED_ID.conf" ] || die "schedule ID does not match file: $f"
}

read_last_state() {
    local f="$1" k="" v=""
    LAST_RUN="-" LAST_EXIT="-" LAST_DURATION=""
    [ -r "$f" ] || return 0
    while IFS='=' read -r k v || [ -n "$k" ]; do
        v="${v%$'\r'}"
        case "$k" in
            LAST_RUN) LAST_RUN="$v" ;;
            LAST_EXIT) LAST_EXIT="$v" ;;
            DURATION_SEC) LAST_DURATION="$v" ;;
        esac
    done < "$f"
}

xml_escape() {
    printf '%s' "$1" | sed 's/&/\&amp;/g; s/</\&lt;/g; s/>/\&gt;/g; s/"/\&quot;/g'
}

# Generate launchd calendar/interval XML for macOS
launchd_schedule_xml() {
    local stype="$1" norm="$2" sec="$3"
    if [ "$stype" = "interval" ]; then
        printf '    <key>StartInterval</key>\n    <integer>%s</integer>\n' "$sec"
        return 0
    fi
    # Explicit cron steps are wall-clock positions, not elapsed launchd intervals.
    if [ "$norm" = "* * * * *" ]; then
        printf '    <key>StartInterval</key>\n    <integer>60</integer>\n'
        return 0
    fi
    awk -v expr="$norm" '
    BEGIN {
        split(expr, f, " ")
        split("Minute Hour Day Month Weekday", keys, " ")
        mins[1]=0; maxs[1]=59
        mins[2]=0; maxs[2]=23
        mins[3]=1; maxs[3]=31
        mins[4]=1; maxs[4]=12
        mins[5]=0; maxs[5]=7

        total = 1
        for (i = 1; i <= 5; i++) {
            if (f[i] == "*") {
                cnt[i] = 1
                vals[i, 1] = "*"
            } else {
                cnt[i] = expand_field(f[i], mins[i], maxs[i], i, vals)
                if (i == 5) {
                    # normalize 7 -> 0 and deduplicate
                    delete seen
                    nc = 0
                    for (j = 1; j <= cnt[i]; j++) {
                        v = vals[i, j] + 0
                        if (v == 7) v = 0
                        if (!seen[v]++) tmp[++nc] = v
                    }
                    for (j = 1; j <= nc; j++) vals[i, j] = tmp[j]
                    cnt[i] = nc
                }
            }
            total *= cnt[i]
            if (total > 500) {
                print "TOO_MANY" > "/dev/stderr"
                exit 2
            }
        }
        print "    <key>StartCalendarInterval</key>"
        if (total > 1) print "    <array>"
        for (i1 = 1; i1 <= cnt[1]; i1++)
        for (i2 = 1; i2 <= cnt[2]; i2++)
        for (i3 = 1; i3 <= cnt[3]; i3++)
        for (i4 = 1; i4 <= cnt[4]; i4++)
        for (i5 = 1; i5 <= cnt[5]; i5++) {
            idx[1]=i1; idx[2]=i2; idx[3]=i3; idx[4]=i4; idx[5]=i5
            print "    <dict>"
            for (k = 1; k <= 5; k++) {
                v = vals[k, idx[k]]
                if (v != "*") {
                    printf "        <key>%s</key>\n        <integer>%s</integer>\n", keys[k], v
                }
            }
            print "    </dict>"
        }
        if (total > 1) print "    </array>"
    }
    function expand_field(s, lo, hi, fi, out,    parts, np, j, p, step, rng, a, b, v, seen, c) {
        c = 0
        np = split(s, parts, ",")
        for (j = 1; j <= np; j++) {
            p = parts[j]
            step = 1
            if (index(p, "/") > 0) {
                split(p, rng, "/")
                step = rng[2] + 0
                p = rng[1]
            }
            if (p == "*") { a = lo; b = hi }
            else if (index(p, "-") > 0) {
                split(p, rng, "-")
                a = rng[1] + 0; b = rng[2] + 0
            } else {
                a = p + 0; b = a
            }
            for (v = a; v <= b; v += step) {
                if (!seen[v]++) out[fi, ++c] = v
            }
        }
        return c
    }' || die "cron expression expands to too many launchd intervals (use '<N>m' or a coarser schedule)"
}

edit_cron() {
    local id="$1" expr="${2:-}"
    command -v crontab >/dev/null 2>&1 || die "crontab not found"
    if ! LC_ALL=C crontab -l > "$work/current" 2> "$work/error"; then
        [ ! -s "$work/current" ] && grep -Eq '^no crontab for [^[:space:]]+$' "$work/error" || die "cannot read crontab, left unchanged: $(<"$work/error")"
    fi
    # Match the complete trailing run command and ID, not prefix IDs or free-form comments.
    awk -v id="$id" '
        $NF == "hihi-schedule:" id && index($0," schedule _run \"" id "\" >/dev/null 2>&1 # ") && $1 !~ /^#/ { next }
        {print}
    ' "$work/current" > "$work/new"
    if [ -n "$expr" ]; then
        case "$HIHI_BIN" in *%*|*"'"*|*$'\n'*|*$'\r'*) die "unsupported cron launcher path" ;; esac
        printf "%s PATH=/usr/local/bin:/usr/bin:/bin:\"\$HOME/.local/bin\" '%s' schedule _run \"%s\" >/dev/null 2>&1 # hihi-schedule:%s\n" "$expr" "$HIHI_BIN" "$id" "$id" >> "$work/new"
    fi
    cmp -s "$work/current" "$work/new" || crontab "$work/new"
}

check_plist() {
    [ ! -L "$1" ] || die "refusing a linked LaunchAgent: $1"
    [ -f "$1" ] || return 0
    grep -Fq "<string>${PLIST_PREFIX}$2</string>" "$1" && grep -Fq '<string>_run</string>' "$1" &&
        grep -Fq "<string>$(xml_escape "$HIHI_BIN")</string>" "$1" || die "not a hihi LaunchAgent: $1"
}
unload_plist() {
    launchctl bootout "$1" >/dev/null 2>&1 || launchctl unload "$2" || die "cannot unload $1"
}
load_plist() {
    launchctl bootstrap "gui/$1" "$2" >/dev/null 2>&1 || launchctl load "$2"
}

install_os_job() {
    local id="$1" sched_raw="$2" os parsed stype norm sec
    os=$(detect_os)
    parsed=$(parse_schedule "$sched_raw")
    IFS=$'\t' read -r stype norm sec <<< "$parsed"
    mkdir -p "$SCHED_STATE_DIR"

    if [ "$os" = "macos" ]; then
        local plist="$PLIST_DIR/${PLIST_PREFIX}${id}.plist"
        local label="${PLIST_PREFIX}${id}"
        local cal_xml path_xml bin_xml id_xml log_xml uid
        cal_xml=$(launchd_schedule_xml "$stype" "$norm" "$sec")
        path_xml=$(xml_escape "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:$HOME/.local/bin")
        bin_xml=$(xml_escape "$HIHI_BIN")
        id_xml=$(xml_escape "$id")
        log_xml=$(xml_escape "$SCHED_STATE_DIR/${id}.launchd.log")
        mkdir -p "$PLIST_DIR"
        uid=$(id -u)
        check_plist "$plist" "$id"
        plist_tmp=$(mktemp "$PLIST_DIR/.hihi.XXXXXXXX")
        cat > "$plist_tmp" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$label</string>
    <key>ProgramArguments</key>
    <array>
        <string>$bin_xml</string>
        <string>schedule</string>
        <string>_run</string>
        <string>$id_xml</string>
    </array>
    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>$path_xml</string>
    </dict>
$cal_xml
    <key>StandardOutPath</key>
    <string>$log_xml</string>
    <key>StandardErrorPath</key>
    <string>$log_xml</string>
</dict>
</plist>
EOF
        local loaded=0
        [ ! -f "$plist" ] || cp -p "$plist" "$work/$id.plist"
        if launchctl print "gui/$uid/$label" >/dev/null 2>&1; then
            [ -f "$plist" ] || die "LaunchAgent label already in use: $label"
            unload_plist "gui/$uid/$label" "$plist"
            loaded=1
        fi
        if ! mv -f "$plist_tmp" "$plist" || ! load_plist "$uid" "$plist"; then
            if [ -f "$work/$id.plist" ]; then
                cp -p "$work/$id.plist" "$plist"
                [ "$loaded" -eq 0 ] || load_plist "$uid" "$plist" || die "restore failed for $label: run hihi schedule sync"
            else
                rm -f "$plist"
            fi
            die "failed to load launchd agent: $plist"
        fi
        plist_tmp=""
    else
        command -v crontab >/dev/null 2>&1 || die "crontab not found"
        local cron_expr="$norm"
        if [ "$stype" = "interval" ]; then
            local val="${norm%[mh]}" unit="${norm#${norm%[mh]}}"
            if [ "$unit" = "m" ]; then
                [ "$val" -le 60 ] && [ $((60 % val)) -eq 0 ] || die "Linux cron interval in minutes must divide 60 (e.g. 5m, 10m, 15m, 30m), or use a 5-field cron expression"
                if [ "$val" = 60 ]; then cron_expr="0 * * * *"; else cron_expr="*/$val * * * *"; fi
            else
                [ "$val" -le 24 ] && [ $((24 % val)) -eq 0 ] || die "Linux cron interval in hours must divide 24 (e.g. 1h, 2h, 4h, 6h, 12h), or use a 5-field cron expression"
                if [ "$val" = 24 ]; then cron_expr="0 0 * * *"; else cron_expr="0 */$val * * *"; fi
            fi
        fi
        edit_cron "$id" "$cron_expr"
    fi
}

remove_os_job() {
    local id="$1" os
    os=$(detect_os)
    if [ "$os" = "macos" ]; then
        local plist="$PLIST_DIR/${PLIST_PREFIX}${id}.plist"
        local label="${PLIST_PREFIX}${id}"
        local uid
        uid=$(id -u)
        check_plist "$plist" "$id"
        if [ -f "$plist" ]; then
            if launchctl print "gui/$uid/$label" >/dev/null 2>&1; then unload_plist "gui/$uid/$label" "$plist"; fi
            rm -f "$plist"
        fi
    else
        edit_cron "$id"
    fi
}

is_os_job_loaded() {
    local id="$1" os
    os=$(detect_os)
    if [ "$os" = "macos" ]; then
        local label="${PLIST_PREFIX}${id}" uid
        uid=$(id -u)
        if launchctl print "gui/$uid/$label" >/dev/null 2>&1; then
            printf 'active\n'
        elif [ -f "$PLIST_DIR/${PLIST_PREFIX}${id}.plist" ]; then
            printf 'unloaded\n'
        else
            printf 'missing\n'
        fi
    else
        if awk -v id="$id" '$1 !~ /^#/ && $NF == "hihi-schedule:" id && index($0, " schedule _run \"" id "\" ") {ok=1} END{exit !ok}' <<< "$cron_list"; then
            printf 'active\n'
        else
            printf 'missing\n'
        fi
    fi
}

cmd_add() {
    local sched_raw="" prompt_arg="" custom_name="" model="" thinking="" out_arg="" notify="0"
    local pos=()
    while [ $# -gt 0 ]; do
        case "$1" in
            --name) [ $# -ge 2 ] || die "--name requires an id"; custom_name="$2"; shift 2 ;;
            --name=*) custom_name="${1#*=}"; shift ;;
            --model) [ $# -ge 2 ] || die "--model requires a pattern"; model="$2"; shift 2 ;;
            --model=*) model="${1#*=}"; shift ;;
            --thinking) [ $# -ge 2 ] || die "--thinking requires a level"; thinking="$2"; shift 2 ;;
            --thinking=*) thinking="${1#*=}"; shift ;;
            --out) [ $# -ge 2 ] || die "--out requires a file path"; out_arg="$2"; shift 2 ;;
            --out=*) out_arg="${1#*=}"; shift ;;
            --notify) notify="1"; shift ;;
            -*) die "unexpected option '$1'" ;;
            *) pos+=("$1"); shift ;;
        esac
    done
    [ "${#pos[@]}" -eq 2 ] || die 'Usage: hihi schedule <schedule> <file|"prompt"> [--name <id>] [--model <pattern>] [--thinking <level>] [--out <file>] [--notify]'
    sched_raw="${pos[0]}"
    prompt_arg="${pos[1]}"
    [ -n "$prompt_arg" ] || die "prompt cannot be empty"

    case "$sched_raw$model$thinking$out_arg$HIHI_VPN_OPT$PWD" in *$'\n'*|*$'\r'*) die "schedule fields must be single lines" ;; esac
    case "$thinking" in ""|off|minimal|low|medium|high|xhigh|max) ;; *) die "invalid --thinking '$thinking'" ;; esac
    case "$HIHI_VPN_OPT" in ""|on|off|1|0) ;; *) die "invalid --vpn (expected on or off)" ;; esac
    parse_schedule "$sched_raw" >/dev/null

    # Resolve prompt file or inline prompt text
    local expanded_arg prompt_dir prompt_abs proj_abs is_inline=0
    expanded_arg=$(expand_tilde "$prompt_arg")
    proj_abs=$(pwd -P)
    if [ -f "$expanded_arg" ]; then
        [ -r "$expanded_arg" ] || die "prompt file not readable: $expanded_arg"
        prompt_dir=$(cd "$(dirname "$expanded_arg")" && pwd -P)
        prompt_abs="$prompt_dir/$(basename "$expanded_arg")"
    else
        case "$prompt_arg" in
            ./*|../*|/*|"~/"*) die "prompt file not found: $expanded_arg" ;;
            *.md) case "$prompt_arg" in *[[:space:]]*) ;; *) die "prompt file not found: $expanded_arg" ;; esac ;;
        esac
        is_inline=1
    fi

    # Generate or validate ID
    local id=""
    if [ -n "$custom_name" ]; then
        id=$(sanitize_id "$custom_name")
        validate_id "$id"
    else
        local base hash_val hash_key
        if [ "$is_inline" -eq 1 ]; then
            base=$(printf '%s' "$prompt_arg" | tr '\r\n' '  ' | cut -c1-24)
            hash_key="$prompt_arg"
        else
            base=$(basename "$prompt_abs" .md)
            hash_key="$prompt_abs"
        fi
        base=$(sanitize_id "$base")
        [ -n "$base" ] || base="task"
        hash_val=$(printf '%s\n%s\n' "$proj_abs" "$hash_key" | cksum | awk '{printf "%04x", $1 % 65536}')
        id="${base}-${hash_val}"
    fi

    validate_id "$id"
    begin_edit
    lock_task "$id"
    local sched_prompt_dir="$proj_abs/.hihi/schedule"
    if [ "$is_inline" -eq 1 ]; then
        prompt_abs="$sched_prompt_dir/${id}.md"
        printf '%s\n' "$prompt_arg" > "$work/prompt"
    fi
    case "$prompt_abs" in *$'\r'*|*$'\n'*) die "invalid prompt path" ;; esac

    local out_abs=""
    if [ -n "$out_arg" ]; then
        out_arg=$(expand_tilde "$out_arg")
        case "$out_arg" in
            /*) out_abs="$out_arg" ;;
            *) out_abs="$proj_abs/$out_arg" ;;
        esac
    fi

    local cfg_file="$SCHED_CFG_DIR/${id}.conf"
    local today
    today=$(date +%Y.%m.%d)
    if [ -e "$cfg_file" ]; then
        [ -f "$cfg_file" ] && [ ! -L "$cfg_file" ] && read_sched_conf "$cfg_file" || die "invalid schedule file: $cfg_file"
        [ -z "$SCHED_CREATED" ] || today="$SCHED_CREATED"
    fi
    if [ "$is_inline" = 1 ]; then
        if [ -L "$proj_abs/.hihi" ] || [ -L "$sched_prompt_dir" ] || [ -L "$prompt_abs" ] || [ -d "$prompt_abs" ]; then
            die "invalid inline prompt path"
        fi
        mkdir -p "$sched_prompt_dir"
    fi
    cat > "$work/config" <<EOF
ID=$id
SCHEDULE=$sched_raw
PROJECT_DIR=$proj_abs
PROMPT_FILE=$prompt_abs
VPN=$HIHI_VPN_OPT
MODEL=$model
THINKING=$thinking
OUT=$out_abs
NOTIFY=$notify
ENABLED=1
CREATED=$today
EOF
    # Hold the previous files until OS registration succeeds. Runs share this lock.
    if [ -f "$cfg_file" ]; then cp -p "$cfg_file" "$work/$id.conf"; fi
    if [ "$is_inline" -eq 1 ]; then
        if [ -f "$prompt_abs" ]; then cp -p "$prompt_abs" "$work/${prompt_abs##*/}"; fi
        rollback_prompt="$prompt_abs"
        mv -f "$work/prompt" "$prompt_abs"
    fi
    rollback="$cfg_file"
    mv -f "$work/config" "$cfg_file"
    install_os_job "$id" "$sched_raw"
    rollback="" rollback_prompt=""
    printf '\033[1;32m[hihi]\033[0m scheduled \033[1;36m%s\033[0m (%s)\n' "$id" "$sched_raw"
    printf '  \033[1;34m%-10s\033[0m %s\n' "project" "$(short_path "$proj_abs")"
    printf '  \033[1;34m%-10s\033[0m %s\n' "prompt" "$(short_path "$prompt_abs")"
    [ -n "$model" ] && printf '  \033[1;34m%-10s\033[0m %s\n' "model" "$model"
    [ -n "$out_abs" ] && printf '  \033[1;34m%-10s\033[0m %s\n' "out" "$(short_path "$out_abs")"
    [ "$notify" = "1" ] && printf '  \033[1;34m%-10s\033[0m %s\n' "notify" "on"
    printf '  \033[1;34m%-10s\033[0m %s\n\n' "config" "$(short_path "$cfg_file")"
}

duration() {
    local n="$1"
    if [ "$n" -ge 3600 ]; then printf '%dh %02dm %02ds' "$((n/3600))" "$((n/60%60))" "$((n%60))"
    elif [ "$n" -ge 60 ]; then printf '%dm %02ds' "$((n/60))" "$((n%60))"
    else printf '%ds' "$n"; fi
}

show_run() {
    local prefix="$1" pid="" start="" now modified="" status
    # Edits also hold a lock. Only a live runner writes the run marker.
    if [ -f "$prefix.lock/run" ] && read -r pid start 2>/dev/null < "$prefix.lock/run" &&
       [[ "$pid" =~ ^[1-9][0-9]*$ && "$start" =~ ^[1-9][0-9]{0,10}$ ]]; then
        if ! kill -0 "$pid" 2>/dev/null; then printf '\033[1;33minterrupted\033[0m (runner gone)\n'; return; fi
        now=$(date +%s)
        case "$(detect_os)" in
            macos) modified=$(stat -f %m "$prefix.log" 2>/dev/null || true) ;;
            linux) modified=$(stat -c %Y "$prefix.log" 2>/dev/null || true) ;;
        esac
        printf '\033[1;33mrunning\033[0m · elapsed %s' "$(duration "$((now > start ? now-start : 0))")"
        if [[ "$modified" =~ ^[1-9][0-9]{0,10}$ ]]; then
            printf ' · last log %s ago' "$(duration "$((now > modified ? now-modified : 0))")"
        fi
        printf '\n'
        return
    fi
    read_last_state "$prefix.last"
    case "$LAST_EXIT" in
        -) printf 'no recorded result\n'; return ;;
        0) status=$'\033[1;32msuccess\033[0m' ;;
        129|130|143) status=$'\033[1;33minterrupted\033[0m' ;;
        *) status=$'\033[1;31mfailed\033[0m' ;;
    esac
    printf '%s · last: %s (exit %s)' "$status" "$LAST_RUN" "$LAST_EXIT"
    if [[ "$LAST_DURATION" =~ ^(0|[1-9][0-9]{0,10})$ ]]; then printf ' · '; duration "$LAST_DURATION"; fi
    printf '\n'
}

cmd_ls() {
    local f cnt=0 os_st cron_list=""
    if [ "$(detect_os)" = linux ]; then cron_list=$(crontab -l 2>/dev/null || true); fi
    printf '\033[1;35mhihi schedules\033[0m  \033[2m(%s)\033[0m\n' "$(short_path "$SCHED_CFG_DIR")"
    if [ ! -d "$SCHED_CFG_DIR" ]; then
        printf '  \033[2mnone\033[0m\n\n'
        return 0
    fi
    for f in "$SCHED_CFG_DIR"/*.conf; do
        [ -e "$f" ] || continue
        read_sched_conf "$f" || continue
        cnt=$((cnt + 1))
        os_st=$(is_os_job_loaded "$SCHED_ID")
        if [ "$SCHED_ENABLED" = "0" ]; then os_st="paused"; fi
        printf '  \033[1;36m%-22s\033[0m %-16s OS: %-8s  ' "$SCHED_ID" "$SCHED_SCHEDULE" "$os_st"
        show_run "$SCHED_STATE_DIR/$SCHED_ID"
        printf '    \033[2m%s  ->  %s%s%s%s\033[0m\n' "$(short_path "$SCHED_PROJECT")" "$(short_path "$SCHED_PROMPT")" "${SCHED_MODEL:+  [model: $SCHED_MODEL]}" "${SCHED_THINKING:+  [effort: $SCHED_THINKING]}" "${SCHED_OUT:+  [out: $(short_path "$SCHED_OUT")]}"
    done
    [ "$cnt" -eq 0 ] && printf '  \033[2mnone\033[0m\n'
    printf '\n'
}

cmd_rm() {
    [ $# -eq 1 ] || die "Usage: hihi schedule rm <id>"
    local id="$1"
    validate_id "$id"
    local cfg_file="$SCHED_CFG_DIR/${id}.conf"
    [ -f "$cfg_file" ] || die "schedule not found: $id"
    begin_edit
    lock_task "$id"
    remove_os_job "$id"
    rm -f "$cfg_file" "$SCHED_CFG_DIR/${id}.prompt.md"
    printf '\033[1;35m[hihi]\033[0m removed schedule %s\n\n' "$id"
}

cmd_toggle() {
    local target="$1"
    shift
    [ $# -eq 1 ] || die "Usage: hihi schedule $([ "$target" = 1 ] && echo resume || echo pause) <id>"
    local id="$1"
    validate_id "$id"
    local cfg_file="$SCHED_CFG_DIR/${id}.conf"
    [ -f "$cfg_file" ] && [ ! -L "$cfg_file" ] || die "schedule not found: $id"
    begin_edit
    lock_task "$id"
    read_sched_conf "$cfg_file" || die "invalid schedule config: $cfg_file"
    cat > "$work/config" <<EOF
ID=$SCHED_ID
SCHEDULE=$SCHED_SCHEDULE
PROJECT_DIR=$SCHED_PROJECT
PROMPT_FILE=$SCHED_PROMPT
VPN=$SCHED_VPN
MODEL=$SCHED_MODEL
THINKING=$SCHED_THINKING
OUT=$SCHED_OUT
NOTIFY=$SCHED_NOTIFY
ENABLED=$target
CREATED=$SCHED_CREATED
EOF
    cp -p "$cfg_file" "$work/$id.conf"
    rollback="$cfg_file"
    mv -f "$work/config" "$cfg_file"
    if [ "$target" = "1" ]; then
        install_os_job "$id" "$SCHED_SCHEDULE"
        rollback=""
        printf '\033[1;32m[hihi]\033[0m resumed schedule %s (%s)\n\n' "$id" "$SCHED_SCHEDULE"
    else
        remove_os_job "$id"
        rollback=""
        printf '\033[1;33m[hihi]\033[0m paused schedule %s\n\n' "$id"
    fi
}

# Only filter the display. Also recognise verbose rows from before the debug
# marker, without hiding old failures or changing the stored log.
debug_rows='^\[pi:debug |^\[pi \+[0-9]+s\] (turn [0-9]+ · waiting for model|[^ ]+ (started|finished)( \([0-9]+ms\))?)$'
show_progress() {
    if [ "$HIHI_DEBUG" = 1 ]; then cat; return; fi
    # No visible lines is a valid result, not a failed task.
    LC_ALL=C grep -aEv --line-buffered "$debug_rows" || [ "$?" -eq 1 ]
}

cmd_logs() {
    local id="" lines="80" follow=0
    while [ $# -gt 0 ]; do
        case "$1" in
            -n) [ $# -ge 2 ] || die "-n requires line count"; lines="$2"; shift 2 ;;
            -f|--follow) follow=1; shift ;;
            --debug) HIHI_DEBUG=1; shift ;;
            -*) die "unexpected option '$1'" ;;
            *) [ -z "$id" ] || die "unexpected arg '$1'"; id="$1"; shift ;;
        esac
    done
    [ -n "$id" ] || die "Usage: hihi schedule logs <id> [-n N] [-f|--follow] [--debug]"
    validate_id "$id"
    [[ "$lines" =~ ^[0-9]+$ ]] || die "expected a non-negative line count"
    local log_file="$SCHED_STATE_DIR/${id}.log"
    if [ "$follow" -eq 1 ] && [ -f "$SCHED_CFG_DIR/$id.conf" ] && [ ! -e "$log_file" ]; then
        mkdir -p "$SCHED_STATE_DIR"
        (set -C; : > "$log_file") 2>/dev/null || [ -f "$log_file" ] || die "cannot open task log"
    fi
    [ -f "$log_file" ] || die "no logs yet for '$id' ($(short_path "$log_file"))"
    if [ "$follow" -eq 0 ]; then
        if [ "$HIHI_DEBUG" = 1 ] || [[ "$lines" =~ ^0+$ ]]; then exec tail -n "$lines" "$log_file"; fi
        show_progress < "$log_file" | tail -n "$lines"
        return
    fi
    if [ "$HIHI_DEBUG" = 1 ]; then exec tail -n "$lines" -F "$log_file"; fi
    # Start a single follower at the Nth last visible line, so a burst of
    # debug events neither displaces milestones nor creates a follow gap.
    if [[ ! "$lines" =~ ^0+$ ]]; then
        lines=$(LC_ALL=C DEBUG_ROWS="$debug_rows" awk -v n="$lines" '
            $0 !~ ENVIRON["DEBUG_ROWS"] { row[count++ % n] = NR }
            END { print "+" (count > n ? row[count % n] : 1) }
        ' "$log_file")
    fi
    exec tail -n "$lines" -F "$log_file" > >(show_progress)
}

send_notify() {
    local title="$1" msg="$2"
    case "$(uname -s)" in
        Darwin)
            command -v osascript >/dev/null 2>&1 && osascript \
                -e 'on run argv' \
                -e 'display notification (item 1 of argv) with title (item 2 of argv)' \
                -e 'end run' "$msg" "$title" >/dev/null 2>&1 || true
            ;;
        Linux)
            command -v notify-send >/dev/null 2>&1 && notify-send "$title" "$msg" >/dev/null 2>&1 || true
            ;;
    esac
}

cmd_sync() {
    local f cnt=0
    [ -d "$SCHED_CFG_DIR" ] || { printf '\033[1;35m[hihi]\033[0m no saved schedules to sync\n\n'; return 0; }
    begin_edit
    for f in "$SCHED_CFG_DIR"/*.conf; do
        [ -e "$f" ] || continue
        read_sched_conf "$f" || die "cannot read $f"
        [ "$SCHED_ENABLED" = "1" ] || continue
        lock_task "$SCHED_ID"
        install_os_job "$SCHED_ID" "$SCHED_SCHEDULE"
        rm -f "$task_lock/pid"; rmdir "$task_lock"; task_lock=""
        cnt=$((cnt + 1))
        printf '\033[1;32m[hihi]\033[0m synced %s (%s)\n' "$SCHED_ID" "$SCHED_SCHEDULE"
    done
    printf '\033[1;35m[hihi]\033[0m synced %d schedule(s)\n\n' "$cnt"
}

# These helpers share the current cmd_run locals. Never merge Pi diagnostics
# into stdout: it is the report, including during a manual run with --out.
run_note() {
    printf '%s\n' "$1" >> "$log_file" || return 1
    if [ "$interactive" = 1 ]; then printf '%s\n' "$1" >&2; fi
}

run_agent() {
    if [ -n "$output_tmp" ]; then
        "$@" </dev/null | tee "$output_tmp" >> "$log_file"
    elif [ "$interactive" = 1 ]; then
        "$@" </dev/null | tee -a "$log_file"
    else
        "$@" </dev/null >> "$log_file"
    fi
}

finish_run() {
    local code="$1" elapsed=$((SECONDS - started)) result stats=""
    trap '' INT TERM HUP
    case "$code" in
        0) result=success ;;
        129|130|143) result=interrupted ;;
        *) result=failed ;;
    esac
    # Count only this run's observed events, even if Ctrl+C killed Pi before
    # settlement. Counts are informational, never a source of exit status.
    if [ -f "$log_file" ]; then
        stats=$(tail -c "+$((log_size + 1))" "$log_file" | LC_ALL=C awk '
            /^\[pi:debug [0-9:]+\] agent (finished|interrupted)$/ { done=1 }
            !done && /^\[pi:debug [0-9:]+\] turn [0-9]+ / { turns++ }
            !done && /^\[pi [0-9:]+\] warning: [^ ]+ failed( |$)/ { errors++ }
            END {
                if (turns) printf " · %d turn%s", turns, (turns == 1 ? "" : "s")
                if (errors) printf " · %d tool error%s", errors, (errors == 1 ? "" : "s")
            }
        ') || stats=""
    fi
    run_note "=== [$(date '+%Y-%m-%d %H:%M:%S')] end $id · $result (exit $code) · $(duration "$elapsed")$stats ==="$'\n' || code=1
    printf 'LAST_RUN=%s\nLAST_EXIT=%d\nDURATION_SEC=%d\n' "$ts" "$code" "$elapsed" > "$task_lock/last"
    mv -f "$task_lock/last" "$last_file"
    if [ "$interactive" -eq 0 ] && [ "$SCHED_NOTIFY" = 1 ]; then
        send_notify "hihi schedule: $id" "$result (exit $code)"
    fi
    return "$code"
}

cmd_run() {
    local interactive="$1" id=""
    shift
    while [ $# -gt 0 ]; do
        case "$1" in
            --debug) HIHI_DEBUG=1 ;;
            -*) die "unexpected option '$1'" ;;
            *) [ -z "$id" ] || die "unexpected arg '$1'"; id="$1" ;;
        esac
        shift
    done
    [ -n "$id" ] || die "Usage: hihi schedule run <id> [--debug]"
    validate_id "$id"
    local cfg_file="$SCHED_CFG_DIR/${id}.conf"
    lock_task "$id"
    [ -f "$cfg_file" ] || die "schedule not found: $id"
    read_sched_conf "$cfg_file" || die "invalid schedule config: $cfg_file"
    [ "$interactive" = 1 ] || [ "$SCHED_ENABLED" = 1 ] || return 0
    local log_file="$SCHED_STATE_DIR/$id.log"
    local last_file="$SCHED_STATE_DIR/$id.last"

    # Rotate log if > 1MB and remember where this run starts.
    local log_size=0
    if [ -f "$log_file" ]; then
        log_size=$(wc -c < "$log_file")
        if [ "$log_size" -gt 1048576 ] && mv -f "$log_file" "${log_file}.1"; then log_size=0; fi
    fi

    local ts rc=0 out_path="" reason="" prompt_text="" started=$SECONDS
    local run_cmd=("$HIHI_BIN" --path "$SCHED_PROJECT")
    ts=$(date '+%Y-%m-%d %H:%M:%S')
    trap 'finish_run 130; exit 130' INT
    trap 'finish_run 143; exit 143' TERM
    trap 'finish_run 129; exit 129' HUP
    printf '%s %s\n' "$$" "$(date +%s)" > "$task_lock/run"
    run_note "=== [$ts] start $id · launching container ===" || reason="cannot write log"
    if [ -n "$reason" ]; then :
    elif [ ! -d "$SCHED_PROJECT" ]; then reason="project directory not found: $SCHED_PROJECT"
    elif [ ! -f "$SCHED_PROMPT" ] || ! prompt_text=$(cat "$SCHED_PROMPT"); then reason="cannot read prompt: $SCHED_PROMPT"
    elif [ ! -x "$HIHI_BIN" ]; then reason="launcher not found: $HIHI_BIN"
    elif [ -n "$SCHED_OUT" ]; then
        if ! out_path=$(date "+$SCHED_OUT") || [ -d "$out_path" ] || [ -L "$out_path" ] ||
           [ "$out_path" -ef "$SCHED_PROMPT" ] || [ "$out_path" -ef "$cfg_file" ] ||
           { [ -e "$out_path" ] && [ ! -f "$out_path" ]; } ||
           ! mkdir -p "$(dirname "$out_path")" || ! output_tmp=$(mktemp "$(dirname "$out_path")/.hihi-out.XXXXXXXX"); then
            reason="cannot prepare output: $SCHED_OUT"
        fi
    fi

    if [ -n "$reason" ]; then
        rc=1
    else
        [ -n "$SCHED_VPN" ] && run_cmd+=(--vpn "$SCHED_VPN")
        run_cmd+=(pi -p --no-session)
        [ -n "$SCHED_MODEL" ] && run_cmd+=(--model "$SCHED_MODEL")
        [ -n "$SCHED_THINKING" ] && run_cmd+=(--thinking "$SCHED_THINKING")
        run_cmd+=(-- "$prompt_text")
        export HIHI_SCHEDULE_RUN=1
        if [ "$interactive" = 1 ]; then
            # Keep the terminal stdout on fd 3 and wait for the stderr mirror to drain.
            { run_agent "${run_cmd[@]}" 2>&1 >&3 | tee -a "$log_file" | show_progress >&2; } 3>&1 || rc=$?
        else
            run_agent "${run_cmd[@]}" 2>> "$log_file" || rc=$?
        fi
        if [ -n "$out_path" ] && [ "$rc" -eq 0 ]; then
            if [ ! -d "$out_path" ] && mv -f "$output_tmp" "$out_path"; then
                output_tmp=""
                [ "$interactive" -eq 0 ] || printf '[hihi] output -> %s\n' "$(short_path "$out_path")" >&2
            else
                rc=1 reason="cannot publish output: $out_path"
            fi
        fi
    fi
    if [ "$rc" -ne 0 ]; then
        printf 'ERROR: %s\n' "${reason:-task or output failed (exit $rc)}" | tee -a "$log_file" >&2 || rc=1
    fi
    finish_run "$rc"
}

cmd_uninstall() {
    local f
    [ -d "$SCHED_CFG_DIR" ] || return 0
    begin_edit
    for f in "$SCHED_CFG_DIR"/*.conf; do
        [ -e "$f" ] || continue
        read_sched_conf "$f" || die "cannot read $f"
        lock_task "$SCHED_ID"
        remove_os_job "$SCHED_ID"
        rm -f "$task_lock/pid"; rmdir "$task_lock"; task_lock=""
    done
}

main() {
    local sub="${1:-}"
    case "$sub" in
        ""|help|-h|--help) usage; exit 0 ;;
        ls|list) shift; cmd_ls "$@" ;;
        add) shift; cmd_add "$@" ;;
        rm|remove|del) shift; cmd_rm "$@" ;;
        pause) shift; cmd_toggle 0 "$@" ;;
        resume) shift; cmd_toggle 1 "$@" ;;
        logs|log) shift; cmd_logs "$@" ;;
        sync) shift; cmd_sync "$@" ;;
        run) shift; cmd_run 1 "$@" ;;
        _run) shift; cmd_run 0 "$@" ;;
        _uninstall) shift; cmd_uninstall "$@" ;;
        *) cmd_add "$@" ;;
    esac
}

main "$@"
