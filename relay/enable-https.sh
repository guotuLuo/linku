#!/usr/bin/env bash
# Activate a dedicated public IPv4 relay after DNS-free HTTP validation works.
# Requires nginx, certbot >= 5.4, the loopback service and linku-acme.conf.
set -euo pipefail
[[ $EUID = 0 ]] || { echo "Run as root." >&2; exit 1; }
cd "$(dirname "$0")"
ip="$(sed -n 's|^LINKU_ORIGIN=https://||p' /etc/linku-relay/relay.env)"
python3 -c 'import ipaddress,sys; ipaddress.IPv4Address(sys.argv[1])' "$ip"
test -f https.conf
test -f /etc/nginx/conf.d/linku-acme.conf
test -x /snap/bin/certbot && PATH="/snap/bin:$PATH"
command -v certbot >/dev/null
curl -fsS --max-time 4 http://127.0.0.1:18744/healthz >/dev/null

# This host already uses iptables-persistent. Never dump unrelated live rules
# or replace the cloud image's instance-services / SSH policy.
allow() {
    local port=$1 label=$2
    local -a rule=(-p tcp -m tcp --dport "$port" -m conntrack --ctstate NEW -m comment --comment "$label" -j ACCEPT)
    iptables -w 5 -C INPUT "${rule[@]}" 2>/dev/null || iptables -w 5 -I INPUT 1 "${rule[@]}"
    local file=/etc/iptables/rules.v4
    if [[ -f "$file" && ! -L "$file" ]] && ! grep -Fq -- "--comment $label " "$file"; then
        local tmp
        tmp="$(mktemp /etc/iptables/linku.XXXXXX)"
        cp -p "$file" "$tmp"
        awk -v add="-A INPUT ${rule[*]}" '
            !added && /^-A INPUT / {print add; added=1}
            {print}
            END {if(!added) exit 1}
        ' "$file" > "$tmp"
        iptables-restore --test < "$tmp"
        if [[ ! -e /etc/linku-relay/before-linku.v4 ]]; then
            cp -p "$file" /etc/linku-relay/before-linku.v4
        fi
        mv "$tmp" "$file"
    fi
}
allow 80 linku-acme
challenge=(certonly --non-interactive --agree-tos --register-unsafely-without-email
    --preferred-profile shortlived --ip-address "$ip" --cert-name "$ip"
    --webroot --webroot-path /var/lib/linku-acme)
if [[ ${1:-} = --dry-run ]]; then
    certbot "${challenge[@]}" --dry-run
    exit 0
fi
certbot "${challenge[@]}" --keep-until-expiring
openssl x509 -in "/etc/letsencrypt/live/$ip/fullchain.pem" -noout -checkip "$ip"
site=/etc/nginx/conf.d/linku-https.conf
sed "s/RELAY_HOST/$ip/g" https.conf > "$site.next"
if [[ -f "$site" ]]; then cp -p "$site" "$site.previous"; fi
mv "$site.next" "$site"
if ! nginx -t; then
    mv "$site" "$site.failed"
    if [[ -f "$site.previous" ]]; then mv "$site.previous" "$site"; fi
    exit 1
fi
systemctl reload nginx
install -d -m 0755 /etc/letsencrypt/renewal-hooks/deploy
cat > /etc/letsencrypt/renewal-hooks/deploy/linku-nginx <<'EOF'
#!/bin/sh
set -e
/usr/sbin/nginx -t
/usr/bin/systemctl reload nginx
EOF
chmod 0755 /etc/letsencrypt/renewal-hooks/deploy/linku-nginx
curl --connect-to "$ip:443:127.0.0.1:443" --retry-connrefused --retry 3 --max-time 8 \
    -fsS "https://$ip/healthz" >/dev/null
allow 443 linku-https
echo "linku HTTPS ready"
