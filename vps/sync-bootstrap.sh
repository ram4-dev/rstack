#!/usr/bin/env bash
# Lo único que se instala a mano en una VPS: baja vps/sync.sh del canal y lo corre. Se instala una
# vez y no se toca más, aunque el sync cambie, porque cada corrida trae la versión del canal.
set -uo pipefail

CHANNEL="${RSTACK_CHANNEL:-vps-live}"
URL="https://raw.githubusercontent.com/ram4-dev/rstack/$CHANNEL/vps/sync.sh"
TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT

if ! curl -fsSL "$URL" -o "$TMP"; then
  printf '%s no pude bajar %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$URL"
  exit 1
fi
RSTACK_CHANNEL="$CHANNEL" bash "$TMP"
