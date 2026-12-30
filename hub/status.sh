#!/usr/bin/env bash
# ---
# name: status.sh
# description: Compact and verbose container, VPN, and Remote Hub status renderer for hihi.
# version: 1.1.0
# updated: 2026.12.30
# ---
show_wg_layer() {
    local layer_dir="$1"
    [ -n "$WG_CONF" ] || return 0
    case "$WG_CONF" in "$layer_dir"/*) ;; *) return 0 ;; esac
    printf '  \033[1;34m%-10s\033[0m %s  \033[2m(%s)\033[0m\n' "vpn" "$([ "$USE_VPN" -eq 1 ] && echo on || echo off)" "$(short_path "$WG_CONF")"
    [ -r "$WG_CONF" ] && awk -F'=' '/^[[:space:]]*(Endpoint|Address|DNS)[[:space:]]*=/{gsub(/^[ \t]+|[ \t\r]+$/,"",$1);gsub(/[ \r]/,"",$2);printf "  \033[1;34m%-10s\033[0m %s\n",tolower($1),$2}' "$WG_CONF"
}

has_proj_agents() {
    local d="$1/.hihi/agents" sub
    [ -d "$d" ] || return 1
    if [ -s "$d/ENVIRONMENT.md" ]; then return 0; fi
    if [ -s "$d/AGENTS.md" ] && [ -n "$(extract_agent_rules "$d/AGENTS.md" 0)" ]; then return 0; fi
    for sub in skills prompts extensions themes; do
        [ -d "$d/$sub" ] && [ -n "$(ls -A "$d/$sub" 2>/dev/null || true)" ] && return 0
    done
    return 1
}

trunc_path() {
    local p="$1" max="$2"
    [ "${#p}" -le "$max" ] && { printf '%s' "$p"; return 0; }
    [ "$max" -lt 6 ] && { printf '%s' "${p:0:$max}"; return 0; }
    case "$p" in
        "~/"*)
            local rest="${p#\~/}" tail="" seg
            while [ -n "$rest" ]; do
                seg="${rest%%/*}"
                if [ "$rest" = "$seg" ]; then rest=""; else rest="${rest#*/}"; fi
                if [ -z "$tail" ]; then tail="$seg"; else tail="$tail/$seg"; fi
                if [ $((5 + ${#rest} + ${#tail})) -le "$max" ] && [ -n "$rest" ]; then
                    tail="$rest"
                    break
                fi
            done
            if [ $((5 + ${#tail})) -le "$max" ]; then
                printf '~/.../%s' "$tail"
                return 0
            fi
            ;;
    esac
    printf '...%s' "${p: -$((max - 3))}"
}

compact_uptime() {
    local s="$1"
    s="${s#Up }"
    s="${s%% (*}"
    case "$s" in
        "Less than a second") printf '<1s' ;;
        "About a minute") printf '~1m' ;;
        "About an hour") printf '~1h' ;;
        *" seconds"|*" second") printf '%ss' "${s%% *}" ;;
        *" minutes"|*" minute") printf '%sm' "${s%% *}" ;;
        *" hours"|*" hour") printf '%sh' "${s%% *}" ;;
        *" days"|*" day") printf '%sd' "${s%% *}" ;;
        *" weeks"|*" week") printf '%sw' "${s%% *}" ;;
        *) printf '%s' "${s:0:8}" ;;
    esac
}

format_vpn_cell() {
    local f="$1" line exit_val="" hs="" v6=""
    [ -s "$f" ] || { printf '\033[1;31munavailable\033[0m|unavailable'; return 0; }
    while IFS= read -r line; do
        case "$line" in
            *"exit "*)
                exit_val="${line#*exit}"
                exit_val=$(printf '%s' "$exit_val" | sed 's/^[[:space:]]*//; s/ · /·/g')
                ;;
            *"vpn "*)
                case "$line" in
                    *"handshake: pending"*) hs="pending" ;;
                    *"handshake: unknown"*) hs="unknown" ;;
                    *"unavailable"*) hs="down" ;;
                esac
                ;;
            *"ipv6 "*)
                case "$line" in
                    *disabled*) ;;
                    *) v6="ipv6!" ;;
                esac
                ;;
            "isolated "*)
                printf '\033[1;32mgw isolated\033[0m|gw isolated'
                return 0
                ;;
            "VPN status unavailable"|"gateway unavailable")
                printf '\033[1;31munavailable\033[0m|unavailable'
                return 0
                ;;
        esac
    done < "$f"
    if [ -n "$exit_val" ]; then
        if [ -n "$v6" ]; then
            printf '\033[1;33m%s (ipv6!)\033[0m|%s (ipv6!)' "$exit_val" "$exit_val"
        elif [ -n "$hs" ]; then
            printf '\033[1;33m%s (%s)\033[0m|%s (%s)' "$exit_val" "$hs" "$exit_val" "$hs"
        else
            printf '\033[1;32m%s\033[0m|%s' "$exit_val" "$exit_val"
        fi
    elif [ -n "$hs" ]; then
        printf '\033[1;31m%s\033[0m|%s' "$hs" "$hs"
    else
        printf '\033[1;31munavailable\033[0m|unavailable'
    fi
}

render_status() {
    local parsed_pairs vpn_tmp cols term_lines layout
    local -a p_id p_cli p_cs p_gw p_gs p_br p_bs p_sf p_ws p_rm p_pp p_cnt p_flg
    local -a vpn_pids bg_pids
    local pid cli_id cs gw_id gs br_id bs sf ws rm_flag pp

    # Pin probes to the IDs returned by the owner-filtered inventory. A name
    # could have been reused by a different container by the time we probe it.
    parsed_pairs=$(docker ps --no-trunc --filter "label=$owner_label" \
        --format '{{.Names}}\t{{.ID}}\t{{.Status}}\t{{.Label "hihi.safe"}}\t{{.Label "hihi.workspace"}}\t{{.Label "hihi.remote"}}\t{{.Image}}' |
        awk -F'\t' '
        $1 ~ /^hihi-(cli|gw|browser)-[0-9]+$/ && length($2)==64 && $2 ~ /^[0-9a-f]+$/ {
            id=$1; sub(/^hihi-(cli|gw|browser)-/,"",id); if(length(id)!=5) next
            if(!seen[id]++) order[++n]=id
            if($1~/^hihi-cli-/){cli[id]=$2; cs[id]=$3; pp[id]=($7 ~ /^hihi-cli:pkg-/)}
            else if($1~/^hihi-browser-/){br[id]=$2; bs[id]=$3}
            else {gw[id]=$2; gs[id]=$3}
            if($4=="1") sf[id]=1
            if($5!="" && !ws[id]) ws[id]=$5
            if($6=="1") rm[id]=1
        }
        END { for(i=1;i<=n;i++){id=order[i]; printf "%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s\n",id,cli[id],cs[id],gw[id],gs[id],br[id],bs[id],sf[id]+0,ws[id],rm[id]+0,pp[id]+0} }') || die "cannot list Docker containers"

    vpn_tmp=$(mktemp -d)
    vpn_pids=()
    bg_pids=()
    p_id=() p_cli=() p_cs=() p_gw=() p_gs=() p_br=() p_bs=() p_sf=() p_ws=() p_rm=() p_pp=() p_cnt=() p_flg=()

    if [ -n "$parsed_pairs" ]; then
        while IFS='|' read -r pid cli_id cs gw_id gs br_id bs sf ws rm_flag pp; do
            [ -z "$ws" ] && [ -n "$cli_id" ] && ws=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/home/hihi"}}{{.Source}}{{end}}{{end}}' "$cli_id" 2>/dev/null || true)
            p_id+=("$pid"); p_cli+=("$cli_id"); p_cs+=("$cs"); p_gw+=("$gw_id"); p_gs+=("$gs")
            p_br+=("$br_id"); p_bs+=("$bs"); p_sf+=("$sf"); p_ws+=("$ws"); p_rm+=("$rm_flag")
            p_pp+=("$pp")

            local cnt="" up=""
            [ -n "$cli_id" ] && { cnt="cli"; up=$(compact_uptime "$cs"); }
            [ -n "$br_id" ] && { cnt="${cnt:+$cnt, }br"; [ -z "$up" ] && up=$(compact_uptime "$bs"); }
            [ -n "$gw_id" ] && { cnt="${cnt:+$cnt, }gw"; [ -z "$up" ] && up=$(compact_uptime "$gs"); }
            [ -n "$up" ] && cnt="$cnt ($up)"
            p_cnt+=("$cnt")

            local flg=""
            [ "$rm_flag" = "1" ] && flg="r"
            [ "$sf" = "1" ] && flg="${flg:+$flg, }s"
            [ -n "$ws" ] && has_proj_agents "$ws" && flg="${flg:+$flg, }pa"
            [ "$pp" = "1" ] && flg="${flg:+$flg, }pp"
            p_flg+=("$flg")

            if [ -n "$gw_id" ]; then
                vpn_pids+=("$pid")
                (
                    if [ -n "$cli_id" ]; then
                        docker exec "$cli_id" /usr/local/bin/hihi vpn 2>/dev/null || printf 'VPN status unavailable\n'
                    else
                        docker exec "$gw_id" sh -c 'echo status | /usr/local/bin/entrypoint.sh ctl' 2>/dev/null || printf 'gateway unavailable\n'
                    fi
                ) > "$vpn_tmp/$pid.raw" && mv "$vpn_tmp/$pid.raw" "$vpn_tmp/$pid.done" &
                bg_pids+=("$!")
            fi
        done <<< "$parsed_pairs"
    fi

    if [ "$verbose" -eq 1 ]; then
        printf '\033[1;35mhihi\033[0m \033[2mv%s\033[0m\n\n' "$HIHI_VERSION"

        printf '\033[1;36mLayer 1 - Default:\033[0m\n'
        [ -f "$SHARE_DIR/config/hihi.conf" ] && printf '  \033[1;34m%-10s\033[0m %s\n' "config" "$(short_path "$SHARE_DIR/config/hihi.conf")"
        [ -f "$SHARE_DIR/config/packages.conf" ] && printf '  \033[1;34m%-10s\033[0m %s\n' "packages" "$(short_path "$SHARE_DIR/config/packages.conf")"
        [ -d "$SHARE_DIR/agents" ] && printf '  \033[1;34m%-10s\033[0m %s -> /tmp/settings/pi/ (ro)\n' "agents" "$(short_path "$SHARE_DIR/agents")"
        show_wg_layer "$SHARE_DIR"
        [ -z "$WG_CONF" ] && printf '  \033[1;34m%-10s\033[0m %s\n' "vpn" "$([ "$USE_VPN" -eq 1 ] && echo on || echo off)"

        printf '\n\033[1;36mLayer 2 - User:\033[0m\n'
        printf '  \033[1;34m%-10s\033[0m %s\n' "config" "$(short_path "$CFG_DIR/hihi.conf")$([ -f "$CFG_DIR/hihi.conf" ] || printf ' (missing)')"
        printf '  \033[1;34m%-10s\033[0m %s\n' "packages" "$(short_path "$CFG_DIR/packages.conf")$([ -f "$CFG_DIR/packages.conf" ] || printf ' (missing)')"
        printf '  \033[1;34m%-10s\033[0m %s -> /tmp/settings/pi\n' "settings" "$(short_path "$CFG_DIR/settings/pi")"
        [ -d "$CFG_DIR/agents" ] && printf '  \033[1;34m%-10s\033[0m %s -> /tmp/settings/pi/ (ro)\n' "agents" "$(short_path "$CFG_DIR/agents")"
        show_wg_layer "$CFG_DIR"

        printf '\n\033[1;36mLayer 3 - Project:\033[0m\n'
        if [ "${#p_id[@]}" -eq 0 ]; then
            printf '  \033[1;35mRunning pair:\033[0m \033[2mnone\033[0m\n\n'
        else
            local i
            for ((i=0; i<${#p_id[@]}; i++)); do
                pid="${p_id[$i]}" cli_id="${p_cli[$i]}" cs="${p_cs[$i]}" gw_id="${p_gw[$i]}" gs="${p_gs[$i]}"
                br_id="${p_br[$i]}" bs="${p_bs[$i]}" sf="${p_sf[$i]}" ws="${p_ws[$i]}" rm_flag="${p_rm[$i]}"
                printf '  \033[1;35mRunning pair %s\033[0m' "$pid"
                [ "$rm_flag" = "1" ] && printf ' \033[1;32m[remote]\033[0m'
                [ "$sf" = "1" ] && printf ' \033[1;33m[safe]\033[0m'
                [ "${p_pp[$i]}" = "1" ] && printf ' \033[1;34m[proj-packages]\033[0m'
                [ -n "$ws" ] && printf '  \033[2m(%s)\033[0m' "$(short_path "$ws")"
                printf '\n'
                if [ -n "$cli_id" ]; then
                    printf '    \033[1;34m%-9s\033[0m %s \033[2m(%s)\033[0m\n' "cli" "hihi-cli-$pid" "$cs"
                    [ -n "$ws" ] && {
                        printf '    \033[1;34m%-9s\033[0m %s -> /home/hihi\n' "home" "$(short_path "$ws")"
                        printf '    \033[1;34m%-9s\033[0m %s -> /tmp/settings/pi\n' "settings" "$(short_path "$CFG_DIR/settings/pi")"
                        printf '    \033[1;34m%-9s\033[0m %s -> /home/hihi/.chat/pi\n' "sessions" "$(short_path "$ws/.chat/pi")"
                        [ -d "$ws/.hihi/agents" ] && printf '    \033[1;34m%-9s\033[0m %s -> /tmp/settings/pi/ (ro)\n' "agents" "$(short_path "$ws/.hihi/agents")"
                    }
                fi
                [ -n "$br_id" ] && printf '    \033[1;34m%-9s\033[0m %s \033[2m(%s)\033[0m\n' "browser" "hihi-browser-$pid" "$bs"
                [ -n "$gw_id" ] && printf '    \033[1;34m%-9s\033[0m %s \033[2m(%s)\033[0m\n' "gw" "hihi-gw-$pid" "$gs"
                printf '\n'
            done
        fi
        show_unmanaged_containers
        [ -x "$SHARE_DIR/remote/remote.sh" ] && HIHI_INTERNAL=1 HIHI_STATE_DIR="$STATE_DIR" HIHI_DEBUG="$debug" "$SHARE_DIR/remote/remote.sh" _status || true
        local i ws_groups=() gws_key existing g_seen g_hdr_printed
        for ((i=0; i<${#p_id[@]}; i++)); do
            gws_key="${p_ws[$i]:-__none__}"
            g_seen=0
            for existing in ${ws_groups[@]:+"${ws_groups[@]}"}; do
                [ "$existing" = "$gws_key" ] && { g_seen=1; break; }
            done
            [ "$g_seen" -eq 0 ] && ws_groups+=("$gws_key")
        done
        local stat_cids=() stat_out sname scpu smem spids
        for ((i=0; i<${#p_id[@]}; i++)); do
            [ -n "${p_cli[$i]}" ] && stat_cids+=("${p_cli[$i]}")
            [ -n "${p_br[$i]}" ] && stat_cids+=("${p_br[$i]}")
            [ -n "${p_gw[$i]}" ] && stat_cids+=("${p_gw[$i]}")
        done
        if [ "${#stat_cids[@]}" -gt 0 ]; then
            stat_out=$(docker stats --no-stream --format '{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.PIDs}}' "${stat_cids[@]}" 2>/dev/null || true)
            if [ -n "$stat_out" ]; then
                local st_names=() st_cpus=() st_used=() st_lim=() st_pids=() sused slim
                local common_lim="" same_lim=1 k cname pid_lbl
                while IFS=$'\t' read -r sname scpu smem spids; do
                    [ -n "$sname" ] || continue
                    sused="${smem%% / *}"
                    if [ "$sused" != "$smem" ]; then slim="${smem#* / }"; else slim=""; fi
                    if [ -z "$common_lim" ]; then
                        common_lim="$slim"
                    elif [ "$slim" != "$common_lim" ]; then
                        same_lim=0
                    fi
                    st_names+=("$sname"); st_cpus+=("$scpu"); st_used+=("$sused"); st_lim+=("$slim"); st_pids+=("$spids")
                done <<< "$stat_out"
                if [ "${#st_names[@]}" -gt 0 ]; then
                    if [ "$same_lim" -eq 1 ] && [ -n "$common_lim" ]; then
                        printf '\033[1;36mResources\033[0m \033[2m(limit %s)\033[0m:\n' "$common_lim"
                    else
                        printf '\033[1;36mResources:\033[0m\n'
                    fi
                    for gws_key in "${ws_groups[@]}"; do
                        g_hdr_printed=0
                        for ((i=0; i<${#p_id[@]}; i++)); do
                            [ "${p_ws[$i]:-__none__}" = "$gws_key" ] || continue
                            pid="${p_id[$i]}"
                            for cname in "hihi-cli-$pid" "hihi-browser-$pid" "hihi-gw-$pid"; do
                                for ((k=0; k<${#st_names[@]}; k++)); do
                                    [ "${st_names[$k]}" = "$cname" ] || continue
                                    if [ "$g_hdr_printed" -eq 0 ]; then
                                        if [ "$gws_key" = "__none__" ]; then
                                            printf '  \033[1;35m(no mount)\033[0m\n'
                                        else
                                            printf '  \033[1;35m%s\033[0m\n' "$(short_path "$gws_key")"
                                        fi
                                        g_hdr_printed=1
                                    fi
                                    if [ "${st_pids[$k]}" = "1" ]; then pid_lbl="PID"; else pid_lbl="PIDs"; fi
                                    if [ "$same_lim" -eq 1 ] && [ -n "$common_lim" ]; then
                                        printf '    \033[1;34m%-18s\033[0m %6s CPU  %9s  %3s %-4s\n' \
                                            "${st_names[$k]}" "${st_cpus[$k]}" "${st_used[$k]}" "${st_pids[$k]}" "$pid_lbl"
                                    else
                                        printf '    \033[1;34m%-18s\033[0m %6s CPU  %9s / %-9s  %3s %-4s\n' \
                                            "${st_names[$k]}" "${st_cpus[$k]}" "${st_used[$k]}" "${st_lim[$k]}" "${st_pids[$k]}" "$pid_lbl"
                                    fi
                                    break
                                done
                            done
                        done
                    done
                    printf '\n'
                fi
            fi
        fi
        for bpid in ${bg_pids[@]:+"${bg_pids[@]}"}; do wait "$bpid" 2>/dev/null || true; done
        if [ "${#vpn_pids[@]}" -gt 0 ]; then
            printf '\033[1;36mVPN Status:\033[0m\n'
            for gws_key in "${ws_groups[@]}"; do
                g_hdr_printed=0
                for ((i=0; i<${#p_id[@]}; i++)); do
                    [ "${p_ws[$i]:-__none__}" = "$gws_key" ] || continue
                    [ -n "${p_gw[$i]}" ] || continue
                    pid="${p_id[$i]}"
                    if [ "$g_hdr_printed" -eq 0 ]; then
                        if [ "$gws_key" = "__none__" ]; then
                            printf '  \033[1;35m(no mount)\033[0m\n'
                        else
                            printf '  \033[1;35m%s\033[0m\n' "$(short_path "$gws_key")"
                        fi
                        g_hdr_printed=1
                    fi
                    printf '    \033[1;34m%s\033[0m' "$pid"
                    [ "${p_sf[$i]}" = "1" ] && printf ' \033[1;33m[safe]\033[0m'
                    printf '\n'
                    if [ -s "$vpn_tmp/$pid.done" ]; then
                        sed 's/^/    /' "$vpn_tmp/$pid.done"
                    else
                        printf '      VPN status unavailable\n'
                    fi
                done
            done
            printf '\n'
        fi
        rm -rf "$vpn_tmp"
        return 0
    fi

    # Compact / responsive mode
    local stty_sz="" stty_rows="" stty_cols=""
    if [ -t 1 ]; then
        stty_sz=$(stty size 2>/dev/null </dev/tty || true)
        if [ -n "$stty_sz" ]; then
            stty_rows="${stty_sz%% *}"
            stty_cols="${stty_sz#* }"
        fi
    fi
    cols="${COLUMNS:-}"
    [ -n "$cols" ] || cols="$stty_cols"
    [ -n "$cols" ] || cols=$(tput cols 2>/dev/null || echo 100)
    case "$cols" in ''|*[!0-9]*) cols=100 ;; esac
    term_lines="${LINES:-}"
    [ -n "$term_lines" ] || term_lines="$stty_rows"
    [ -n "$term_lines" ] || term_lines=$(tput lines 2>/dev/null || echo 40)
    case "$term_lines" in ''|*[!0-9]*) term_lines=40 ;; esac
    if [ "$cols" -ge 95 ]; then layout="table"; else layout="list"; fi

    local wg_ep="" wg_addr="" vpn_hdr=""
    if [ "$USE_VPN" -eq 1 ] && [ -n "$WG_CONF" ] && [ -r "$WG_CONF" ]; then
        wg_ep=$(awk -F'=' '/^[[:space:]]*Endpoint[[:space:]]*=/{gsub(/[ \t\r]/,"",$2);sub(/:.*/,"",$2);print $2;exit}' "$WG_CONF")
        wg_addr=$(awk -F'=' '/^[[:space:]]*Address[[:space:]]*=/{gsub(/[ \t\r]/,"",$2);print $2;exit}' "$WG_CONF")
        vpn_hdr="vpn on (${wg_ep:-wg0}${wg_addr:+ · $wg_addr})"
    elif [ "$USE_VPN" -eq 1 ]; then
        vpn_hdr="vpn on"
    else
        vpn_hdr="vpn off"
    fi

    local footer_text="" unmanaged_out="" remote_out="" config_out=""
    unmanaged_out=$(show_unmanaged_containers)
    [ -x "$SHARE_DIR/remote/remote.sh" ] && remote_out=$(HIHI_INTERNAL=1 HIHI_STATE_DIR="$STATE_DIR" HIHI_DEBUG="$debug" HIHI_COLS="$cols" "$SHARE_DIR/remote/remote.sh" _status --compact || true)
    if [ "$cols" -ge 95 ]; then
        config_out=$(printf '\033[1;36mConfig:\033[0m\n  L1 %s  \033[2m·\033[0m  L2 %s\n  \033[2mRun `hihi ls -v` for full mounts, DNS/IPv6, and device timestamps.\033[0m' "$(short_path "$SHARE_DIR")" "$(short_path "$CFG_DIR")")
    else
        config_out=$(printf '\033[1;36mConfig:\033[0m\n  L1 %s · L2 %s\n  \033[2mRun `hihi ls -v` for full details.\033[0m' "$(short_path "$SHARE_DIR")" "$(short_path "$CFG_DIR")")
    fi
    [ -n "$unmanaged_out" ] && footer_text="${footer_text}${unmanaged_out}"$'\n\n'
    [ -n "$remote_out" ] && footer_text="${footer_text}${remote_out}"$'\n\n'
    footer_text="${footer_text}${config_out}"
    local footer_lines=0
    if [ -n "$footer_text" ]; then
        footer_lines=$(printf '%s\n\n' "$footer_text" | wc -l | tr -d ' ')
    fi

    local n="${#p_id[@]}" pair_lines=0
    if [ "$n" -eq 0 ]; then
        pair_lines=2
    elif [ "$layout" = "table" ]; then
        pair_lines=$((n + 4))
    else
        pair_lines=$((n * 2 + 3))
    fi
    local total_lines=$((2 + pair_lines + footer_lines))

    local live=0
    if [ -t 1 ] && [ "${#vpn_pids[@]}" -gt 0 ] && [ "$total_lines" -lt "$term_lines" ]; then
        live=1
    fi

    if [ "$live" -eq 0 ]; then
        for bpid in ${bg_pids[@]:+"${bg_pids[@]}"}; do wait "$bpid" 2>/dev/null || true; done
    fi

    local ws_w=$((cols - 68))
    [ "$ws_w" -lt 24 ] && ws_w=24
    [ "$ws_w" -gt 48 ] && ws_w=48

    print_pair_entry() {
        local idx="$1" vpn_spec="$2"
        local pid="${p_id[$idx]}" ws_s cnt="${p_cnt[$idx]}" flg="${p_flg[$idx]}"
        ws_s=$(short_path "${p_ws[$idx]}")
        local vpn_col="${vpn_spec%%|*}" vpn_raw="${vpn_spec#*|}"
        if [ "$layout" = "table" ]; then
            local ws_t pad=""
            ws_t=$(trunc_path "$ws_s" "$ws_w")
            local pad_n=$((26 - ${#vpn_raw}))
            [ "$pad_n" -gt 0 ] && printf -v pad '%*s' "$pad_n" ''
            printf '  \033[1;35m%-5s\033[0m  %-*s  %-15s  %b%s  %s' "$pid" "$ws_w" "$ws_t" "$cnt" "$vpn_col" "$pad" "$flg"
        else
            local flg_tag="" max_ws=$((cols - 11))
            [ -n "$flg" ] && { flg_tag=" [$flg]"; max_ws=$((max_ws - ${#flg_tag})); }
            local ws_t
            ws_t=$(trunc_path "$ws_s" "$max_ws")
            printf '  \033[1;35m%-5s\033[0m  %s\033[2m%s\033[0m\n         %s \033[2m·\033[0m %b' "$pid" "$ws_t" "$flg_tag" "$cnt" "$vpn_col"
        fi
    }

    printf '\033[1;35mhihi\033[0m \033[2mv%s  ·  %s\033[0m\n\n' "$HIHI_VERSION" "$vpn_hdr"
    if [ "$n" -eq 0 ]; then
        printf '\033[1;36mPairs:\033[0m \033[2mnone\033[0m\n\n'
    else
        printf '\033[1;36mPairs\033[0m \033[2m(%d running)\033[0m\n' "$n"
        if [ "$layout" = "table" ]; then
            printf '  \033[2m%-5s  %-*s  %-15s  %-26s  %s\033[0m\n' "ID" "$ws_w" "WORKSPACE" "CONTAINERS" "VPN EXIT" "FLAGS"
        fi
        local i vspec
        for ((i=0; i<n; i++)); do
            if [ -z "${p_gw[$i]}" ]; then
                vspec='\033[2m-\033[0m|-'
            elif [ "$live" -eq 1 ]; then
                vspec='\033[2mchecking...\033[0m|checking...'
            else
                vspec=$(format_vpn_cell "$vpn_tmp/${p_id[$i]}.done")
            fi
            print_pair_entry "$i" "$vspec"
            printf '\n'
        done
        printf '  \033[2mflags: r=remote · s=safe · pa=proj-agents · pp=proj-packages\033[0m\n\n'
    fi

    [ -n "$footer_text" ] && printf '%s\n\n' "$footer_text"

    if [ "$live" -eq 1 ]; then
        local pending="${#vpn_pids[@]}" ticks=0 max_ticks=80
        local -a done_arr=()
        local i
        for ((i=0; i<n; i++)); do done_arr+=(0); done
        while [ "$pending" -gt 0 ] && [ "$ticks" -lt "$max_ticks" ]; do
            local progressed=0
            for ((i=0; i<n; i++)); do
                [ "${done_arr[$i]}" -eq 0 ] || continue
                [ -n "${p_gw[$i]}" ] || { done_arr[$i]=1; continue; }
                pid="${p_id[$i]}"
                if [ -f "$vpn_tmp/$pid.done" ]; then
                    done_arr[$i]=1
                    pending=$((pending - 1))
                    progressed=1
                    local vspec up_lines
                    vspec=$(format_vpn_cell "$vpn_tmp/$pid.done")
                    if [ "$layout" = "table" ]; then
                        # After footer_text\n, cursor is on line below footer.
                        # Below pair row i are: (n-1-i) pair rows, flags line, blank line, footer_lines.
                        up_lines=$(( (n - 1 - i) + 3 + footer_lines ))
                        printf '\033[%dA\r\033[K' "$up_lines"
                        print_pair_entry "$i" "$vspec"
                        printf '\033[%dB\r' "$up_lines"
                    else
                        # Below pair i's detail row are: (n-1-i)*2 pair rows, flags line, blank line, footer_lines.
                        up_lines=$(( (n - 1 - i) * 2 + 3 + footer_lines ))
                        printf '\033[%dA\r\033[K' "$up_lines"
                        local vpn_col="${vspec%%|*}"
                        printf '         %s \033[2m·\033[0m %b' "${p_cnt[$i]}" "$vpn_col"
                        printf '\033[%dB\r' "$up_lines"
                    fi
                fi
            done
            if [ "$pending" -gt 0 ] && [ "$progressed" -eq 0 ]; then
                sleep 0.1
                ticks=$((ticks + 1))
            fi
        done
        if [ "$pending" -gt 0 ]; then
            for ((i=0; i<n; i++)); do
                [ "${done_arr[$i]}" -eq 0 ] || continue
                [ -n "${p_gw[$i]}" ] || continue
                local up_lines
                if [ "$layout" = "table" ]; then
                    up_lines=$(( (n - 1 - i) + 3 + footer_lines ))
                    printf '\033[%dA\r\033[K' "$up_lines"
                    print_pair_entry "$i" '\033[1;33mtimeout\033[0m|timeout'
                    printf '\033[%dB\r' "$up_lines"
                else
                    up_lines=$(( (n - 1 - i) * 2 + 3 + footer_lines ))
                    printf '\033[%dA\r\033[K' "$up_lines"
                    printf '         %s \033[2m·\033[0m \033[1;33mtimeout\033[0m' "${p_cnt[$i]}"
                    printf '\033[%dB\r' "$up_lines"
                fi
            done
            for bpid in ${bg_pids[@]:+"${bg_pids[@]}"}; do
                kill "$bpid" 2>/dev/null || true
            done
        fi
        for bpid in ${bg_pids[@]:+"${bg_pids[@]}"}; do wait "$bpid" 2>/dev/null || true; done
    fi

    rm -rf "$vpn_tmp"
}

if [ "$watch" -eq 1 ] && [ -t 1 ]; then
    trap 'printf "\033[?25h"; exit 0' INT TERM
    while true; do
        printf '\033[H\033[2J'
        render_status
        sleep 3
    done
else
    render_status
fi
exit 0
