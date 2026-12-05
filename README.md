# rstack

Nuestro flujo de issues, encima de [pstack](../pstack/) de poteto. pstack aporta los principios y los playbooks; rstack agrega cómo partimos el trabajo en issues y cómo un agente resuelve cada uno.

| Pieza | Para qué |
|---|---|
| [`/rstack:plan-issues`](skills/plan-issues/SKILL.md) | Dimensiona un problema y decide si se hace en la sesión o en issues. Un cambio acoplado tiene un solo dueño; el contrato compartido va primero, como código. |
| [`/rstack:issue-worker`](skills/issue-worker/SKILL.md) | Resuelve un issue por etapas: research, diseño, specs, implementación, review, tests y PR. |
| [`/rstack:rpi-research-design`](skills/rpi-research-design/SKILL.md) | Research y discusión de diseño al estilo HumanLayer. |
| [`rstack:factory-*`](agents/) | Los subagentes de cada etapa del worker. |

Lo que cambia por repo (labels, modelos por complejidad, comandos de test, cómo se prueba y se mergea una PR) no vive acá: cada repo lo declara en una sección `## Perfil rstack` de su `docs/issue-workflow.md`. Las claves y sus valores por defecto están en [`skills/issue-worker/perfil.md`](skills/issue-worker/perfil.md).

Atribuciones y licencias de lo adaptado: [`NOTICE.md`](NOTICE.md).

## Instalar

```sh
claude plugin marketplace add ram4-dev/pstack
claude plugin install rstack@cursor-plugins
```

O desde Claude Code: `/plugin marketplace add ram4-dev/pstack` y `/plugin install rstack@cursor-plugins`. Instala pstack solo, porque rstack lo declara como dependencia. Reiniciá Claude Code para que aparezcan las skills.

El marketplace se llama `cursor-plugins` porque es el nombre que trae el `marketplace.json` de upstream; cambiarlo haría chocar cada merge. No agregues también `cursor/plugins` como marketplace en la misma máquina: tendría el mismo nombre.

Si tenías copias sueltas en `~/.claude/skills/plan-issues` o `~/.claude/skills/rpi-research-design`, borralas después de instalar: si no, Claude ve las dos versiones.

## Cambiar rstack

1. Editá `rstack/` en una rama y subí `version` en [`.claude-plugin/plugin.json`](.claude-plugin/plugin.json). Claude Code solo ve una actualización si cambia la versión.
2. Validá: `claude plugin validate rstack`.
3. PR contra el fork, nunca contra upstream: `gh pr create --repo ram4-dev/pstack --base main`.
4. Después del merge, en cada máquina:

   ```sh
   claude plugin marketplace update cursor-plugins
   claude plugin update rstack@cursor-plugins
   ```

   y reiniciá Claude Code.

## Traer cambios de upstream

`origin` es `ram4-dev/pstack` y `upstream` es `cursor/plugins`. Nunca pushees a `upstream`.

```sh
git fetch upstream
git switch -c sync/upstream-$(date +%Y%m%d) origin/main
git merge upstream/main
```

- Nuestros cambios fuera de `rstack/` son solo la entrada `rstack` de `.claude-plugin/marketplace.json`. Si ese archivo choca, quedate con lo de upstream y volvé a agregar la entrada al final de `plugins`.
- No edites `pstack/` ni `harness/`: son de upstream. `harness/pstack/claude-code/` lo genera upstream con `node scripts/generate-pstack-harness-trees.mjs`; si el merge lo deja desactualizado, corré `node scripts/generate-pstack-harness-trees.mjs --check` y regeneralo.
- Abrí la PR con `gh pr create --repo ram4-dev/pstack --base main`. Al mergearla, pstack se actualiza en cada máquina con `claude plugin marketplace update cursor-plugins` y `claude plugin update pstack@cursor-plugins`.
