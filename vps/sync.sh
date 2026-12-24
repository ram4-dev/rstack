#!/usr/bin/env bash
# Sincroniza una VPS con el canal de rstack: reglas y skills para Codex/OpenCode, el plugin de
# Claude Code y el binario de rulesync. Lo corre un timer; a mano también sirve.
#
#   ~/.aiglobal/sync.sh                 # el canal por defecto (vps-live)
#   RSTACK_CHANNEL=v1.4.0 sync.sh       # congelar esta máquina en una versión
#
# Sale con 0 aunque alguna parte no aplique (una VPS sin Claude Code no falla por el plugin).
set -uo pipefail

CHANNEL="${RSTACK_CHANNEL:-vps-live}"
AIGLOBAL="${RSTACK_AIGLOBAL:-$HOME/.aiglobal}"
RAW="https://raw.githubusercontent.com/ram4-dev/rstack/$CHANNEL/vps/rulesync.jsonc"
export PATH="$HOME/.rulesync/bin:/usr/local/bin:$PATH"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

mkdir -p "$AIGLOBAL" && cd "$AIGLOBAL" || { log "no pude entrar a $AIGLOBAL"; exit 1; }

# El config no se mantiene en la máquina: se baja del canal en cada corrida, así una skill nueva
# en el canal llega sin tocar nada local. Si la descarga falla, se sigue con el que ya está.
if downloaded=$(curl -fsSL "$RAW"); then
  printf '%s\n' "$downloaded" > rulesync.jsonc.next
  if [ -n "${RSTACK_CHANNEL:-}" ]; then
    sed -i.bak "s/\"ref\": *\"[^\"]*\"/\"ref\": \"$RSTACK_CHANNEL\"/g" rulesync.jsonc.next
  fi
  if cmp -s rulesync.jsonc.next rulesync.jsonc 2>/dev/null; then
    rm -f rulesync.jsonc.next
  else
    mv rulesync.jsonc.next rulesync.jsonc
    log "config actualizado desde $CHANNEL"
  fi
else
  log "no pude bajar el config de $CHANNEL; sigo con el local"
fi

if command -v rulesync >/dev/null 2>&1; then
  rulesync update >/dev/null 2>&1 || true
else
  curl -fsSL https://github.com/dyoshikawa/rulesync/releases/latest/download/install.sh | bash >/dev/null 2>&1 || true
  command -v rulesync >/dev/null 2>&1 && ln -sf "$HOME/.rulesync/bin/rulesync" "$HOME/.local/bin/rulesync" 2>/dev/null || true
fi

# Instalar clona el repo varias veces, así que sólo se hace si el canal avanzó o cambió el config.
# El commit se pregunta por la API, que no cuenta como clone. Si no contesta, se instala igual.
head=$(curl -fsSL --max-time 20 -H 'Accept: application/vnd.github.sha' "https://api.github.com/repos/ram4-dev/rstack/commits/$CHANNEL" 2>/dev/null) || head=""
[[ "$head" =~ ^[0-9a-f]{40}$ ]] || { head=""; log "no pude leer el commit de $CHANNEL; instalo igual"; }
is_current() { [ -n "$head" ] && [ "$(cat "$1" 2>/dev/null)" = "$2" ]; }
mark_current() { if [ -n "$head" ]; then printf '%s\n' "$2" > "$1"; fi; }

before=$(find "$HOME/.agents/skills" "$HOME/.config/opencode/skills" -name SKILL.md 2>/dev/null | wc -l)
installed="$head $(cksum < rulesync.jsonc)"
if [ -d .rulesync ] && is_current .installed "$installed"; then
  echo "  sin cambios en $CHANNEL (${head:0:7})"
elif rulesync install --update 2>&1 | tail -1 | sed 's/^/  /'; then
  mark_current .installed "$installed"
fi
# generate no usa la red: corre siempre, y repara lo que se haya tocado a mano en la máquina.
rulesync generate 2>&1 | tail -1 | sed 's/^/  /'
after=$(find "$HOME/.agents/skills" "$HOME/.config/opencode/skills" -name SKILL.md 2>/dev/null | wc -l)
log "canal=$CHANNEL skills=$before->$after rulesync=$(rulesync --version 2>/dev/null)"

if command -v claude >/dev/null 2>&1 && ! is_current .plugin-installed "$head"; then
  if claude plugin marketplace update rstack >/dev/null 2>&1; then
    log "plugin: marketplace al día"
    if claude plugin update rstack@rstack >/dev/null 2>&1; then
      log "plugin: rstack actualizado"
      mark_current .plugin-installed "$head"
    fi
  fi
fi

# MCP de Agent Notifications: el bundle y el lanzador viajan con el canal, así entra en cada
# corrida igual que las reglas. La clave del agente vive en la máquina, no en el repo.
MCP_DIR="$AIGLOBAL/mcp"
mkdir -p "$MCP_DIR"
for file in agent-notifications.mjs an-mcp.mjs an-cli.mjs an.mjs; do
  if curl -fsSL "https://raw.githubusercontent.com/ram4-dev/rstack/$CHANNEL/mcp/$file" -o "$MCP_DIR/$file.next"; then
    if cmp -s "$MCP_DIR/$file.next" "$MCP_DIR/$file" 2>/dev/null; then
      rm -f "$MCP_DIR/$file.next"
    else
      mv "$MCP_DIR/$file.next" "$MCP_DIR/$file"
      log "mcp: $file actualizado"
    fi
  else
    rm -f "$MCP_DIR/$file.next"
  fi
done
# El CLI `an`, para los agentes que no hablan MCP (los threads de Capy, el Architect).
if [ -f "$MCP_DIR/an.mjs" ] && [ -f "$MCP_DIR/an-cli.mjs" ]; then
  chmod +x "$MCP_DIR/an.mjs"
  mkdir -p "$HOME/.local/bin" && ln -sf "$MCP_DIR/an.mjs" "$HOME/.local/bin/an"
fi
if [ -f "$MCP_DIR/an-mcp.mjs" ] && command -v node >/dev/null 2>&1; then
  curl -fsSL "https://raw.githubusercontent.com/ram4-dev/rstack/$CHANNEL/mcp/mcp-config.mjs" -o "$MCP_DIR/mcp-config.mjs" \
    && node "$MCP_DIR/mcp-config.mjs" "$MCP_DIR/an-mcp.mjs" | sed 's/^/  /'
fi

# heavy-turn, los turnos de los comandos pesados. Se reemplaza con mv: bash lee el script mientras
# corre, y uno que está esperando su turno sigue con la versión con la que arrancó.
BIN_DIR="$AIGLOBAL/bin"
mkdir -p "$BIN_DIR" "$HOME/.local/bin"
if curl -fsSL "https://raw.githubusercontent.com/ram4-dev/rstack/$CHANNEL/scripts/heavy-turn" -o "$BIN_DIR/heavy-turn.next"; then
  if cmp -s "$BIN_DIR/heavy-turn.next" "$BIN_DIR/heavy-turn" 2>/dev/null; then
    rm -f "$BIN_DIR/heavy-turn.next"
  else
    chmod +x "$BIN_DIR/heavy-turn.next" && mv "$BIN_DIR/heavy-turn.next" "$BIN_DIR/heavy-turn"
    log "heavy-turn actualizado"
  fi
else
  rm -f "$BIN_DIR/heavy-turn.next"
fi
if [ -x "$BIN_DIR/heavy-turn" ]; then ln -sf "$BIN_DIR/heavy-turn" "$HOME/.local/bin/heavy-turn"; fi
