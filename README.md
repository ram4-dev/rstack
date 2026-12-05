# rstack

Nuestro flujo de issues, encima de [pstack](../pstack/) de poteto. **rstack no tiene un flujo propio:** el agente corre `poteto-mode` y sus playbooks tal como están. rstack solo agrega cómo partimos el trabajo en issues, quién los toma, un review adversarial obligatorio y cómo se acepta la PR.

| Pieza | Para qué |
|---|---|
| [`/rstack:plan-issues`](skills/plan-issues/SKILL.md) | Dimensiona un problema y decide si se hace en la sesión o en issues. Un cambio acoplado tiene un solo dueño; el contrato compartido va primero, como código. Las dependencias son relaciones *blocked by* nativas de GitHub. |
| [`/rstack:issue-worker`](skills/issue-worker/SKILL.md) | Resuelve un issue con el playbook de pstack que corresponda y lo lleva hasta merge-ready. |
| [`rstack:verifier`](agents/verifier.md) | Review adversarial con Opus: intenta romper cada criterio de aceptación sobre el HEAD y termina con `VEREDICTO: PASS` o `FAIL`. |
| [`hooks/`](hooks/hooks.json) | Hace obligatorio al verifier (ver abajo). |
| [`factory/`](factory/README.md) | `issue-factory`: en una VM, convierte issues con `agent:ready` de uno o varios repos en threads de T3 Code que corren el worker. |

## Flujo

En verde, lo que es pstack sin cambios; en naranja, lo que agrega rstack.

```mermaid
flowchart TD
  P([Problema o feature]) --> U["<b>plan-issues</b><br/>dueño de cada estado, contrato primero"]
  U --> D{"¿Chico y sin riesgo alto?"}
  D -- sí --> S["En la sesión<br/>playbook Feature o Bug fix"] --> PR
  D -- no --> I["Issues con criterios de aceptación<br/>blocked by nativo · label de listo"]
  I --> W0["<b>issue-worker</b> · perfil, autor = dueño,<br/>sin bloqueos abiertos"]
  W0 --> PB["poteto-mode<br/>Feature · Bug fix · Refactoring…<br/>poteto-agent + worker.md"]
  PB --> V["<b>rstack:verifier</b> (Opus)<br/>intenta romper cada CA sobre el HEAD"]
  V -- FAIL --> PB
  V -- PASS --> PR["Opening a PR"]
  PR --> B["Babysit en modo drive<br/>hasta merge-ready"]
  B --> MG(["Merge según el perfil<br/>sin merge en el perfil: acepta el dueño"])
  classDef ps stroke:#16a34a,stroke-width:2px
  classDef rs stroke:#f59e0b,stroke-width:2px
  class S,PB,PR,B ps
  class U,I,W0,V,MG rs
```

## El review adversarial es obligatorio

No depende de que el agente siga la skill. Los hooks del plugin, solo en ramas `agent/issue-*` (las del factory):

- **niegan** abrir la PR, pasarla a lista, ponerle el label de review y mergearla (con `gh`, `gh api` o el tool de PR de T3) si el HEAD actual no tiene un `PASS` de `rstack:verifier`, o si tiene algún `FAIL`;
- **niegan** lanzar el verifier con un modelo que no sea Opus;
- al terminar el verifier, **registran** su veredicto en `.git/rstack/verdicts/<sha>.jsonl` solo si el HEAD es el que revisó, el árbol está limpio y el transcript muestra que todas sus respuestas vinieron de Opus. Nadie más puede escribir ahí;
- **no dejan cerrar el turno** con la PR abierta y el HEAD sin `PASS`, salvo que el issue esté en `falló`.

`RSTACK_GATE=1` lo activa en cualquier rama y `RSTACK_GATE=0` lo apaga.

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
2. Validá: `claude plugin validate rstack` y `node --test rstack/factory/test/*.test.mjs rstack/hooks/test/*.test.mjs`.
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
