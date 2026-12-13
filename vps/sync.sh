#!/usr/bin/env bash
# Sincroniza una VPS con el canal de rstack: reglas y skills para Codex/OpenCode, el plugin de
# Claude Code y el binario de rulesync. Lo corre un timer; a mano también sirve.
#
#   ~/.aiglobal/sync.sh                 # el canal por defecto (vps-live)
#   RSTACK_CHANNEL=v1.4.0 sync.sh       # forzar una versión puntual
#
# Sale con 0 aunque alguna parte no aplique (una VPS sin Claude Code no falla por el plugin).
set -uo pipefail

CHANNEL="${RSTACK_CHANNEL:-vps-live}"
AIGLOBAL="${RSTACK_AIGLOBAL:-$HOME/.aiglobal}"
export PATH="$HOME/.rulesync/bin:/usr/local/bin:$PATH"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

cd "$AIGLOBAL" || { log "no existe $AIGLOBAL"; exit 1; }

if command -v rulesync >/dev/null 2>&1; then
  rulesync update >/dev/null 2>&1 || true
fi

# El canal se lee del config de la máquina; RSTACK_CHANNEL lo pisa para una corrida puntual.
if [ "$CHANNEL" != "$(grep -o '"ref": *"[^"]*"' rulesync.jsonc | head -1 | sed 's/.*"\(.*\)"/\1/')" ]; then
  sed -i.bak "s/\"ref\": *\"[^\"]*\"/\"ref\": \"$CHANNEL\"/g" rulesync.jsonc
  log "canal cambiado a $CHANNEL"
fi

before=$(find "$HOME/.agents/skills" "$HOME/.config/opencode/skills" -name SKILL.md 2>/dev/null | wc -l)
rulesync install --update 2>&1 | tail -1 | sed 's/^/  /'
rulesync generate 2>&1 | tail -1 | sed 's/^/  /'
after=$(find "$HOME/.agents/skills" "$HOME/.config/opencode/skills" -name SKILL.md 2>/dev/null | wc -l)
log "canal=$CHANNEL skills=$before->$after rulesync=$(rulesync --version 2>/dev/null)"

if command -v claude >/dev/null 2>&1; then
  claude plugin marketplace update rstack >/dev/null 2>&1 && log "plugin: marketplace al día"
  claude plugin update rstack@rstack >/dev/null 2>&1 && log "plugin: rstack actualizado"
fi
