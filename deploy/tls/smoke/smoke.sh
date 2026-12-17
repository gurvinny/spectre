#!/usr/bin/env bash
# End-to-end check of docker-compose.tls.yml: the real overlay and the pinned
# nginx, with echo stubs standing in for the sensor and web app.
#
#   deploy/tls/smoke/smoke.sh      (from anywhere; needs docker, curl, openssl, python3)
#
# Exits non-zero on the first route, header or hardening check that fails.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../../.." && pwd)
HOST=spectre.smoke.test
HTTP_PORT=${SMOKE_HTTP_PORT:-18080}
HTTPS_PORT=${SMOKE_HTTPS_PORT:-18443}
WORK=$(mktemp -d)
export COMPOSE_PROJECT_NAME=spectre-tls-smoke

dc() {
  SPECTRE_TLS_HOST=$HOST SPECTRE_TLS_CERT=$WORK/tls.crt SPECTRE_TLS_KEY=$WORK/tls.key \
  TLS_HTTP_PORT=$HTTP_PORT TLS_HTTPS_PORT=$HTTPS_PORT \
    docker compose --project-directory "$REPO" -f "$REPO/docker-compose.yml" \
      -f "$REPO/docker-compose.tls.yml" -f "$HERE/compose.yml" "$@"
}
cleanup() { dc down -v --remove-orphans >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

fails=0
ok()   { printf '  ok    %s\n' "$1"; }
bad()  { printf '  FAIL  %s\n' "$1"; fails=$((fails + 1)); }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1: got '$2', want '$3'"; fi; }

openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=$HOST" \
  -addext "subjectAltName=DNS:$HOST" -keyout "$WORK/tls.key" -out "$WORK/tls.crt" 2>/dev/null
chmod 0644 "$WORK/tls.key"   # the bind mount is read by root in the container

dc up -d --quiet-pull --wait --wait-timeout 60 >/dev/null

url="https://$HOST:$HTTPS_PORT"
c() { curl -sS --max-time 5 --cacert "$WORK/tls.crt" --resolve "$HOST:$HTTPS_PORT:127.0.0.1" "$@"; }
field() { python3 -c "import json,sys; d=json.load(sys.stdin); print(eval(sys.argv[1], {}, {'d': d}))" "$1"; }

echo "routes"
check "/api/ -> sensor"        "$(c "$url/api/overview" | field "d['service']")" sensor
check "/health -> sensor"      "$(c "$url/health" | field "d['service']")" sensor
check "/healthz -> web"        "$(c "$url/healthz" | field "d['service']")" web
check "/ws -> sensor"          "$(c "$url/ws" | field "d['service']")" sensor
check "/ -> web"               "$(c "$url/" | field "d['service']")" web
check "/boards -> web"         "$(c "$url/boards?x=1" | field "d['path']")" "/boards?x=1"

echo "headers"
spoof=$(c -H "X-Forwarded-For: 203.0.113.9" "$url/api/overview")
xff=$(field "d['headers'].get('x-forwarded-for', '')" <<<"$spoof")
if [ -n "$xff" ] && [ "${xff#*203.0.113.9}" = "$xff" ]; then ok "X-Forwarded-For overwritten ($xff)"
else bad "X-Forwarded-For kept the client's value: '$xff'"; fi
check "X-Forwarded-Proto https" "$(field "d['headers'].get('x-forwarded-proto')" <<<"$spoof")" https
check "Host is the name, no port" "$(field "d['headers'].get('host')" <<<"$spoof")" "$HOST"
# Browsers open WebSockets over HTTP/1.1 (HTTP/2 forbids the Upgrade header).
ws=$(c --http1.1 -H "Upgrade: websocket" -H "Connection: Upgrade" "$url/ws")
check "/ws forwards Upgrade"    "$(field "d['headers'].get('upgrade')" <<<"$ws")" websocket
check "/ws forwards Connection" "$(field "d['headers'].get('connection', '').lower()" <<<"$ws")" upgrade
check "no nginx version banner" "$(c -o /dev/null -D - "$url/" | tr -d '\r' | grep -i '^server:' | tr 'A-Z' 'a-z')" "server: nginx"

echo "plain HTTP"
loc=$(curl -sS --max-time 5 -o /dev/null -w '%{http_code} %{redirect_url}' "http://127.0.0.1:$HTTP_PORT/api/x?y=1")
check "80 redirects to the TLS name" "$loc" "301 https://$HOST/api/x?y=1"

echo "hardening"
id() { dc ps -q "$1"; }
for s in sensor web; do
  check "$s publishes no port" "$(docker inspect -f '{{json .HostConfig.PortBindings}}' "$(id $s)")" "{}"
  check "$s drops all caps" "$(docker inspect -f '{{json .HostConfig.CapDrop}}' "$(id $s)")" '["ALL"]'
  check "$s no-new-privileges" "$(docker inspect -f '{{json .HostConfig.SecurityOpt}}' "$(id $s)")" '["no-new-privileges:true"]'
done
t=$(id tls)
check "tls drops all caps" "$(docker inspect -f '{{json .HostConfig.CapDrop}}' "$t")" '["ALL"]'
check "tls keeps four caps" "$(docker inspect -f '{{range .HostConfig.CapAdd}}{{.}} {{end}}' "$t" | tr ' ' '\n' | sed 's/^CAP_//' | sort | xargs)" \
  "CHOWN NET_BIND_SERVICE SETGID SETUID"
check "tls no-new-privileges" "$(docker inspect -f '{{json .HostConfig.SecurityOpt}}' "$t")" '["no-new-privileges:true"]'
check "tls image pinned by digest" "$(docker inspect -f '{{.Config.Image}}' "$t" | grep -c '^nginx:[0-9.]*-alpine@sha256:[0-9a-f]\{64\}$')" 1
check "nginx workers not root" "$(docker exec "$t" sh -c "ps -o user,args | awk '/nginx: worker/ && !/awk/ {print \$1}' | sort -u")" nginx

if [ "$fails" -ne 0 ]; then echo "$fails check(s) failed"; dc logs --no-color tls | tail -20; exit 1; fi
echo "all checks passed"
