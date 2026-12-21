# ---
# name: vpn.Dockerfile
# description: Minimal Alpine WireGuard sidecar with strict iptables kill-switch and ctl socket.
# version: 1.12.6
# updated: 2026.12.18
# ---
FROM alpine:3.21

RUN apk add --no-cache wireguard-tools iptables iproute2 socat ca-certificates && cat <<'HIHI_EOF' > /usr/local/bin/entrypoint.sh
#!/bin/sh
set -eu
CONF="/etc/wireguard/wg0.conf" WG_CONF="/run/wg.conf" WG_ENV="/run/wg.env" READY="/run/wg.ready"
die() { printf 'vpn-entrypoint: %s\n' "$1" >&2; exit 1; }

read_config() {
    read -r addr mtu ep_ip ep_port gw dev < "$WG_ENV"
}

vpn_on() {
    read_config
    rm -f /run/direct "$READY"
    # Fail closed even when a live namespace is restarted or reconfigured.
    iptables -P OUTPUT DROP
    iptables -P INPUT DROP
    iptables -P FORWARD DROP
    iptables -F
    iptables -A INPUT -i lo -j ACCEPT
    iptables -A OUTPUT -o lo -j ACCEPT
    ip link show wg0 >/dev/null 2>&1 || ip link add dev wg0 type wireguard
    wg setconf wg0 "$WG_CONF"
    ip -4 address flush dev wg0
    ip -4 address add "$addr" dev wg0
    ip link set mtu "$mtu" up dev wg0
    ip -4 route replace "$ep_ip/32" via "$gw" dev "$dev"
    ip -4 route replace default dev wg0
    iptables -A INPUT -i "$dev" -p udp -s "$ep_ip" --sport "$ep_port" -j ACCEPT
    iptables -A INPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
    iptables -A OUTPUT -o "$dev" -p udp -d "$ep_ip" --dport "$ep_port" -j ACCEPT
    host_targets="$gw"
    hd_ip=$(awk '/[[:space:]]host\.docker\.internal([[:space:]]|$)/{print $1; exit}' /etc/hosts 2>/dev/null || true)
    [ -n "$hd_ip" ] && [ "$hd_ip" != "$gw" ] && host_targets="$host_targets $hd_ip"
    [ -n "${HIHI_HOST_IP:-}" ] && host_targets="$host_targets $HIHI_HOST_IP"
    for tip in $host_targets; do
        printf '%s' "$tip" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' || continue
        [ "$tip" = "$gw" ] || ip -4 route replace "$tip/32" via "$gw" dev "$dev" 2>/dev/null || true
        for hp in $(printf '%s' "${HIHI_HOST_PORTS:-11434,1234}" | tr ',' ' '); do
            case "$hp" in ''|*[!0-9]*) continue ;; esac
            [ "$hp" -ge 1 ] && [ "$hp" -le 65535 ] && iptables -A OUTPUT -o "$dev" -p tcp -d "$tip" --dport "$hp" -j ACCEPT
        done
    done
    if [ "${HIHI_BROWSER_PORT:-}" = "6080" ]; then
        iptables -A INPUT -i "$dev" -p tcp --dport 6080 -j ACCEPT
        iptables -A OUTPUT -o "$dev" -p tcp --sport 6080 -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
    fi
    iptables -A OUTPUT -o wg0 -j ACCEPT
    iptables -t mangle -F 2>/dev/null && iptables -t mangle -A POSTROUTING -o wg0 -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu 2>/dev/null || true
    : > "$READY"
}

vpn_off() {
    read_config
    rm -f "$READY"
    if ip link show wg0 >/dev/null 2>&1; then ip link del wg0; fi
    ip -4 route del "$ep_ip/32" 2>/dev/null || true
    ip -4 route replace default via "$gw" dev "$dev"
    iptables -F
    iptables -P INPUT ACCEPT
    iptables -P FORWARD DROP
    iptables -P OUTPUT ACCEPT
    iptables -t mangle -F 2>/dev/null || true
    : > /run/direct
}

if [ "${1:-}" = "ctl" ]; then
    IFS= read -r cmd || exit 0
    if [ "$cmd" = status ]; then
        if [ -f /run/direct ]; then echo direct
        elif [ -f "$READY" ] && ip -4 route show default | grep -q 'dev wg0'; then
            wg show wg0 latest-handshakes | awk '{if ($2>t)t=$2}END{print "isolated",t+0}'
        else echo unavailable; fi
        exit 0
    fi
    mkdir /run/vpn.lock 2>/dev/null || die "VPN busy"
    trap 'rmdir /run/vpn.lock' EXIT
    case "$cmd" in
        on) vpn_on; echo "vpn: on" ;;
        off) vpn_off; echo "vpn: off" ;;
        restart) vpn_on; echo "vpn: restarted" ;;
        *) echo "vpn: invalid command" >&2; exit 1 ;;
    esac
    exit 0
fi

[ -r "$CONF" ] || die "missing $CONF"
trap 'rm -f "$WG_CONF" "$WG_ENV" "$READY"; ip link del wg0 2>/dev/null || true' EXIT
trap 'exit 1' INT TERM
umask 077

meta=$(awk -v out="$WG_CONF" 'BEGIN{mtu=ENVIRON["HIHI_VPN_MTU"]; if(mtu=="")mtu="1380"}{
    gsub(/\r/,""); sub(/[[:space:]]*#.*/,""); gsub(/^[[:space:]]+|[[:space:]]+$/,"")
    if($0=="")next
    if($0~/^\[.*\]$/){sec=$0; if(sec=="[Interface]"||sec=="[Peer]")print $0>out; next}
    if(sec!="[Interface]"&&sec!="[Peer]")next
    i=index($0,"="); if(!i)next
    k=substr($0,1,i-1); v=substr($0,i+1); gsub(/[[:space:]]+$/,"",k); gsub(/^[[:space:]]+/,"",v)
    sk=sec":"k
    if(sk=="[Interface]:Address"){split(v,a,","); gsub(/[[:space:]]+/,"",a[1]); addr=a[1]}
    else if(sk=="[Interface]:MTU")mtu=v
    else if(sk~/^\[Interface\]:(DNS|PostUp|PostDown|PreUp|PreDown|Table|SaveConfig)$/)next
    else{if(sk=="[Peer]:Endpoint")ep=v; print k" = "v>out}
} END{printf "%s\t%s\t%s\n",addr,mtu,ep}' "$CONF")

IFS=$(printf '\t') read -r addr mtu endpoint <<EOF
$meta
EOF
[ -n "$addr" ] && [ -n "$endpoint" ] || die "missing Address or Endpoint"
printf '%s' "$addr" | grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}(/[0-9]{1,2})?$' || die "expected IPv4 Address"
case "$mtu" in *[!0-9]*|"") die "invalid MTU" ;; esac
[ "$mtu" -ge 576 ] && [ "$mtu" -le 9000 ] || die "MTU out of range"
ep_host=${endpoint%:*} ep_port=${endpoint##*:}
case "$ep_port" in *[!0-9]*|"") die "invalid port" ;; esac
[ "$ep_port" -ge 1 ] && [ "$ep_port" -le 65535 ] || die "port out of range"

case "$ep_host" in
    [0-9]*.[0-9]*.[0-9]*.[0-9]*) ep_ip="$ep_host" ;;
    *) ep_ip=$(getent ahostsv4 "$ep_host" | awk '{print $1; exit}') ;;
esac
printf '%s' "$ep_ip" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' || die "bad endpoint IP"
sed -i "s|^Endpoint = .*|Endpoint = $ep_ip:$ep_port|" "$WG_CONF"

read -r gw dev <<EOF
$(ip -4 route show default | awk 'NR==1{for(i=1;i<=NF;i++){if($i=="via")g=$(i+1);if($i=="dev")d=$(i+1)}print g,d}')
EOF
[ -n "$gw" ] && [ -n "$dev" ] || die "no default IPv4 route"

printf '%s %s %s %s %s %s\n' "$addr" "$mtu" "$ep_ip" "$ep_port" "$gw" "$dev" > "$WG_ENV"
ip6tables -P OUTPUT DROP
ip6tables -P INPUT DROP
ip6tables -P FORWARD DROP
ip6tables -F
vpn_on
exec socat -T 10 TCP-LISTEN:51821,bind=127.0.0.1,reuseaddr,fork,max-children=8 EXEC:"/usr/local/bin/entrypoint.sh ctl"
HIHI_EOF
RUN chmod 0755 /usr/local/bin/entrypoint.sh

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
