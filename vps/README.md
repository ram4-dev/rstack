# vps

El árbol fuente de [rulesync](https://github.com/dyoshikawa/rulesync) para las VPS que toman issues. No es un plugin: son archivos planos que se generan en el home de cada máquina.

## Qué trae y qué no

Trae **las reglas del flujo** en el formato nativo de cada herramienta (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.agents/`) y **las skills portables** para Codex y OpenCode. `codexcli` las deja en `~/.agents/skills/`, el directorio que leen las herramientas que siguen el estándar de AGENTS.md.

No trae:

- las skills de Claude Code: las pone el plugin `rstack@rstack`, y copiarlas acá las haría aparecer dos veces;
- `plan-issues`, `reframe`, `sharpen`, `in-your-own-words` ni `factory/`: son del captain, que vive en PVE y corre sobre Claude Code;
- las skills de autoría de pstack (`automate-me`, `reflect`, `poteto-help`, `recall`, `teach`…), que son para una persona en su máquina, no para una sesión desatendida.

## Cómo lo consume una VPS

Cada máquina tiene un `~/.aiglobal/rulesync.jsonc` con el contenido de [`rulesync.jsonc`](rulesync.jsonc) y corre:

```sh
cd ~/.aiglobal
rulesync install && rulesync generate
```

`install` baja los sources a `.rulesync/*/.curated/` y `generate` escribe los archivos nativos. Para saber si el repo central avanzó, `rulesync install --outdated`; para detectar drift contra el repo, `rulesync generate --check`.

El config vive en la máquina porque rulesync lee su `rulesync.jsonc` del directorio actual y escribe `.rulesync/` ahí: esas 8 líneas son lo único local, y todo lo demás viene del repo.

`ref` apunta al canal `vps-live`, una rama que sólo se mueve cuando se publica una release. Así ninguna VPS se edita a mano: se taggea y se mueve el canal.

## Cómo se mantiene al día

Cada máquina corre [`sync.sh`](sync.sh) por cron. El script baja la versión del canal, sincroniza skills y reglas, actualiza el binario de rulesync y, si hay Claude Code, el plugin.

En la máquina se instala una sola cosa, [`sync-bootstrap.sh`](sync-bootstrap.sh), que no vuelve a cambiar: cada corrida baja el `sync.sh` del canal, así que las mejoras al sync llegan solas.

```sh
curl -fsSL https://raw.githubusercontent.com/ram4-dev/rstack/vps-live/vps/sync-bootstrap.sh -o ~/.aiglobal/sync.sh
chmod +x ~/.aiglobal/sync.sh
printf '17 4 * * * %s/.aiglobal/sync.sh >> %s/.aiglobal/sync.log 2>&1\n@reboot %s/.aiglobal/sync.sh >> %s/.aiglobal/sync.log 2>&1\n' \
  "$HOME" "$HOME" "$HOME" "$HOME" > /tmp/rstack-cron
crontab /tmp/rstack-cron && crontab -l
```

Para publicar: se mergea la release, se taggea y se mueve el canal.

```sh
git tag -a v1.4.0 -m "v1.4.0: ..."
git push origin v1.4.0
git push origin v1.4.0:vps-live --force-with-lease
```

Desde ese momento las VPS lo toman en la próxima corrida del cron, sin tocar ninguna. Para congelar una máquina, se le cambia el `ref` a un tag y deja de seguir el canal.

## Antes de correrlo en una máquina que ya tiene config

`delete` va en `false` a propósito. Con `true`, rulesync barre del directorio de skills de cada target todo lo que esa corrida no generó, y no distingue un skill instalado por otro instalador de uno viejo. Además, si `~/.claude/CLAUDE.md` es un symlink o un archivo que puso la imagen de la máquina (como en instabox), rulesync escribe a través y se lo come: importá ese contenido al árbol antes, o activá `preserveUnmanagedRuleContent`.
