# ---
# name: hihi.bashrc
# description: Interactive bashrc for hihi CLI container.
# version: "1.23.2"
# updated: "2026.12.30"
# ---
[[ $- == *i* ]] || return 0
[ -d "$HOME/.local/bin" ] && case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) export PATH="$HOME/.local/bin:$PATH" ;; esac
# A workspace may contain the host launcher in ~/.local/bin.
hihi() { /usr/local/bin/hihi "$@"; }
export CLICOLOR=1 LESS='-R'
export GCC_COLORS='error=01;31:warning=01;35:note=01;36:caret=01;32:locus=01:quote=01'
export LS_COLORS='di=1;34:ln=1;36:so=1;35:pi=33:ex=1;32:bd=1;33:cd=1;33:su=37;41:sg=30;43:tw=30;42:ow=34;42'
export LESS_TERMCAP_mb=$'\e[1;31m' LESS_TERMCAP_md=$'\e[1;36m' LESS_TERMCAP_me=$'\e[0m' LESS_TERMCAP_se=$'\e[0m' LESS_TERMCAP_so=$'\e[1;44;33m' LESS_TERMCAP_ue=$'\e[0m' LESS_TERMCAP_us=$'\e[1;32m'
alias ls='ls --color=auto' ll='ls -lah --color=auto' la='ls -A --color=auto' grep='grep --color=auto' diff='diff --color=auto'

__hihi_wg() {
    __ip="" __cc="" __city=""
    [ -d /sys/class/net/wg0 ] || { __HIHI_TRIED=""; rm -f /tmp/.hihi-vpn-cache; return 1; }
    if [ ! -s /tmp/.hihi-vpn-cache ] && [ -z "${__HIHI_TRIED:-}" ]; then
        __HIHI_TRIED=1; HIHI_INTERNAL=1 hihi _fetch >/dev/null 2>&1 || true
    fi
    if [ -s /tmp/.hihi-vpn-cache ]; then
        IFS=$'\t' read -r __ip __cc __city < /tmp/.hihi-vpn-cache
    else
        __ip="unverified"
    fi
}

printf '\n \e[1;35m█   ▀ █   ▀\e[0m  \e[2mv%s ·\e[0m \e[1;34m%s\e[0m\n' "${HIHI_VERSION:-unknown}" "${HIHI_HOST_PWD:-$PWD}"
printf ' \e[1;35m█▀█ █ █▀█ █\e[0m  \e[2mrun \x27hihi\x27 for status · \x27hihi vpn on|off|restart\x27\e[0m\n'
printf '              \e[2mvpn checking...\e[0m'
if __hihi_wg; then
    __loc="${__cc:-}${__city:+ · $__city}"
    printf '\r\e[K              \e[1;36mvpn\e[0m \e[1;32m%s\e[0m%b\n' "${__ip:-wg0}" "${__loc:+ \e[1;33m($__loc)\e[0m}"
else
    if [ "${HIHI_GATEWAY:-0}" = 1 ]; then
        printf '\r\e[K              \e[1;33mno wg0 (run hihi vpn to check gateway)\e[0m\n'
    else
        printf '\r\e[K              \e[1;33mdirect (no vpn)\e[0m\n'
    fi
fi

__hihi_last_h="init"
__hihi_ps1() {
    local rc=$? br="" sym='\[\e[1;32m\]' ipc='\[\e[1;36m\]' vpn="no-vpn" nl="" h_now __ip __cc __city proj=""
    [ "$rc" -ne 0 ] && sym='\[\e[1;31m\]'
    h_now=$(HISTTIMEFORMAT='' history 1 2>/dev/null || true)
    [ "$h_now" != "$__hihi_last_h" ] && nl='\n'
    __hihi_last_h="$h_now"
    if __hihi_wg; then
        vpn="${__ip:-wg0}${__cc:+ $__cc}"
    else
        ipc='\[\e[1;31m\]'
    fi
    [ -n "${HIHI_PROJECT:-}" ] && proj=":${HIHI_PROJECT}"
    br=$(git symbolic-ref --short HEAD 2>/dev/null || git rev-parse --short HEAD 2>/dev/null || true)
    # Expand branch and project text as data, never as prompt syntax.
    __hihi_branch="$br" __hihi_project="$proj" __hihi_vpn="$vpn"
    [ -z "$br" ] || br=' \[\e[1;33m\](${__hihi_branch})\[\e[0m\]'
    PS1="${nl}\[\e[1;35m\][hihi\${__hihi_project} ${ipc}\${__hihi_vpn}\[\e[1;35m\]]\[\e[0m\] \[\e[1;34m\]\w\[\e[0m\]${br} ${sym}\$\[\e[0m\] "
}
PROMPT_COMMAND=__hihi_ps1
