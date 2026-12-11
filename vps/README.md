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

`ref` apunta a `main` hasta que el repo tenga tags. Cuando exista `v1.1.0`, cambialo por el tag en los dos sources y la máquina queda pineada a una versión que se mueve sólo cuando alguien la mueve.

## Antes de correrlo en una máquina que ya tiene config

`delete` va en `false` a propósito. Con `true`, rulesync barre del directorio de skills de cada target todo lo que esa corrida no generó, y no distingue un skill instalado por otro instalador de uno viejo. Además, si `~/.claude/CLAUDE.md` es un symlink o un archivo que puso la imagen de la máquina (como en instabox), rulesync escribe a través y se lo come: importá ese contenido al árbol antes, o activá `preserveUnmanagedRuleContent`.
