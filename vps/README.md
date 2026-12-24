# vps

El árbol fuente de [rulesync](https://github.com/dyoshikawa/rulesync) para las VPS que toman issues. No es un plugin: son archivos planos que se generan en el home de cada máquina.

## Qué trae y qué no

Trae **las reglas del flujo** en el formato nativo de cada herramienta (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.agents/`) y **las skills portables** para Codex y OpenCode. `codexcli` las deja en `~/.agents/skills/`, el directorio que leen las herramientas que siguen el estándar de AGENTS.md.

No trae:

- las skills de Claude Code: las pone el plugin `rstack@rstack`, y copiarlas acá las haría aparecer dos veces;
- `captain`, `issue-dispatch`, `plan-issues`, `reframe`, `sharpen` ni `in-your-own-words`: son del Captain, que vive en [su propia máquina](../README.md#dónde-corre-cada-rol) y las lee del plugin o de un checkout de rstack;
- las skills de autoría de pstack (`automate-me`, `reflect`, `poteto-help`, `recall`, `teach`…), que son para una persona en su máquina, no para una sesión desatendida.

## Cómo lo consume una VPS

Una máquina no mantiene nada: `~/.aiglobal/rulesync.jsonc` se baja de [`rulesync.jsonc`](rulesync.jsonc) del canal en cada corrida del sync. Agregar o sacar una skill es un cambio acá, en un PR, y llega sola.

`install` baja los sources a `.rulesync/*/.curated/` y `generate` escribe los archivos nativos. Para saber si el repo central avanzó, `rulesync install --outdated`; para detectar drift, `rulesync generate --check`.

`ref` apunta al canal `vps-live`, una rama que sólo se mueve cuando se publica una release. Una máquina que tiene que quedarse en una versión se congela con `RSTACK_CHANNEL=v1.4.0` en su cron, sin tocar el config compartido.

## Cómo se mantiene al día

Cada máquina corre [`sync.sh`](sync.sh) por cron. El script baja la versión del canal, sincroniza skills y reglas, actualiza el binario de rulesync y, si hay Claude Code, el plugin.

En la máquina se instala una sola cosa, [`sync-bootstrap.sh`](sync-bootstrap.sh), que no vuelve a cambiar: cada corrida baja el `sync.sh` del canal, así que las mejoras al sync llegan solas.

```sh
curl -fsSL https://raw.githubusercontent.com/ram4-dev/rstack/vps-live/vps/sync-bootstrap.sh -o ~/.aiglobal/sync.sh
chmod +x ~/.aiglobal/sync.sh
printf '*/15 * * * * %s/.aiglobal/sync.sh >> %s/.aiglobal/sync.log 2>&1\n@reboot %s/.aiglobal/sync.sh >> %s/.aiglobal/sync.log 2>&1\n' \
  "$HOME" "$HOME" "$HOME" "$HOME" > /tmp/rstack-cron
crontab /tmp/rstack-cron && crontab -l
```

Cada 15 minutos, porque una corrida sin novedades no clona nada: le pregunta a la API de GitHub en qué commit está el canal y, si es el que ya instaló, saltea `rulesync install` y la actualización del plugin. `rulesync generate` corre siempre, sin usar la red, y repara lo que se haya tocado a mano. Si la API no contesta o una instalación falla, la próxima corrida vuelve a instalar.

Para forzar una instalación completa: `rm -f ~/.aiglobal/.installed ~/.aiglobal/.plugin-installed` y correr el sync.

## Cómo se publica

No se taggea a mano: el workflow `Release` corre [`scripts/release.mjs`](../scripts/release.mjs) cuando se mergea un PR desde una rama `release/`. Taggea el HEAD y mueve el canal. Un PR común no publica nada.

Para armar ese PR:

```sh
node scripts/release.mjs          # --minor, --major, --merge, --dry-run
```

Desde ese momento las VPS lo toman en la próxima corrida del cron, sin tocar ninguna. La skill [`deploy`](../skills/deploy/SKILL.md) es el procedimiento para un agente.

## Antes de correrlo en una máquina que ya tiene config

`delete` va en `false` a propósito. Con `true`, rulesync barre del directorio de skills de cada target todo lo que esa corrida no generó, y no distingue un skill instalado por otro instalador de uno viejo. Además, si `~/.claude/CLAUDE.md` es un symlink o un archivo que puso la imagen de la máquina (como en instabox), rulesync escribe a través y se lo come: importá ese contenido al árbol antes, o activá `preserveUnmanagedRuleContent`.

## MCP de Agent Notifications

El sync baja `mcp/` del canal y lo deja en `~/.aiglobal/mcp/`:

- `agent-notifications.mjs` es el servidor ya compilado: no clona ni compila nada en la máquina;
- `an-mcp.mjs` resuelve la clave del agente (`AN_KEY` o `~/.config/agent-notifications/<agente>.key`), pone `AN_URL` y arranca;
- `mcp-config.mjs` escribe la configuración de Claude Code, Codex y OpenCode, cada uno con su `AN_AGENT`.

Una máquina nueva sólo necesita sus claves, una por cliente, creadas desde la app; el sync no las toca. La config de cada cliente se reescribe en cada corrida y no pisa otros servidores MCP.

## heavy-turn

El sync baja [`heavy-turn`](../docs/heavy-turn.md) del canal a `~/.aiglobal/bin/` y lo enlaza en `~/.local/bin/heavy-turn`, igual que el CLI `an`. Si ahí había una copia puesta a mano, la reemplaza por el enlace.
