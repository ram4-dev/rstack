# rstack

[pstack](https://github.com/cursor/plugins/tree/main/pstack) de poteto y nuestro flujo de issues, en un solo plugin de Claude Code. **rstack no tiene un flujo propio:** el agente corre `poteto-mode` y sus playbooks tal como vienen de upstream. rstack agrega cómo partimos el trabajo en issues, quién los toma, la verificación formal antes del TDD, un review adversarial obligatorio y cómo se acepta la PR.

| Pieza | Para qué |
|---|---|
| [`/rstack:poteto-mode`](skills/poteto-mode/SKILL.md) y el resto de las skills de pstack | El estilo de trabajo y los playbooks (Feature, Bug fix, Babysit…), con los delegados `rstack:poteto-agent` y `rstack:comment-sicko`. Vienen de upstream sin tocar, salvo el prefijo y el bloque de verificación formal que inyecta el sync: ver [Traer cambios de pstack](#traer-cambios-de-pstack). |
| [`/rstack:plan-issues`](skills/plan-issues/SKILL.md) | Dimensiona un problema y decide si se hace en la sesión o en issues. Un cambio acoplado tiene un solo dueño; el contrato compartido va primero, como código. Las dependencias son relaciones *blocked by* nativas de GitHub. |
| [`/rstack:issue-worker`](skills/issue-worker/SKILL.md) | Resuelve un issue con el playbook de poteto-mode que corresponda y lo lleva hasta merge-ready. |
| [`/rstack:statechart`](skills/statechart/SKILL.md) | Verificación formal antes del TDD: corre un modelo TLA+ con TLC o una prueba Lean 4 y reporta el contraejemplo. Es del worker. |
| [`/rstack:create-formal-verification-skill`](skills/create-formal-verification-skill/SKILL.md) | Genera la spec y el comando de un repo que todavía no tiene verificación formal. |
| [`/rstack:reframe`](skills/reframe/SKILL.md), [`/rstack:sharpen`](skills/sharpen/SKILL.md), [`/rstack:in-your-own-words`](skills/in-your-own-words/SKILL.md) | Las tres del captain: nombrar el problema con el vocabulario del campo, hacer la tarea más profunda en vez de más grande, y devolver el objetivo con otras palabras antes de escribir un issue. |
| [`/rstack:vault-env`](skills/vault-env/SKILL.md) | Da secretos a un proyecto o a un proceso desde la Secret Vault sin que los valores pasen por el contexto: `vault-env` para el `.env` o el proceso, y el uso opaco por MCP o `/api/use` cuando el secreto se usa y no se copia. |
| [`rstack:verifier`](agents/verifier.md) | Review adversarial con Opus: intenta romper cada criterio de aceptación sobre el HEAD y termina con `VEREDICTO: PASS` o `FAIL`. |
| [`hooks/`](hooks/hooks.json) | Hace obligatorio al verifier (ver abajo). |
| [`factory/`](factory/README.md) | `issue-factory`: en una VM, convierte issues con `agent:ready` de uno o varios repos en threads de T3 Code que corren el worker. |

## Flujo

En violeta, el dueño; en verde, lo que es pstack sin cambios; en naranja, lo que agrega rstack; en azul, GitHub; en rojo, los hooks deterministas.

![Flujo de rstack: planificar, despachar, resolver, review adversarial y aceptar, desde que se crea el issue hasta el merge de la PR](docs/flujo.svg)

### Quién corre qué

El mismo plugin sirve a dos roles, y cada uno carga lo que necesita.

**Captain** — en la VM del despacho, con Claude Code. Dimensiona, parte y despacha: `plan-issues`, `reframe`, `sharpen`, `in-your-own-words` y `factory/`. No corre playbooks: no hace TDD, no corre la verificación formal y no toca la PR. Le alcanza con el contrato del perfil (labels, `verificar`, `verificar formal`, `merge`) para despachar y aceptar.

**Worker** — la sesión que toma un issue y lo lleva hasta el merge: `issue-worker`, `poteto-mode` con sus playbooks y sus principios, `tdd`, `architect`, `statechart` antes del TDD, `show-me-your-work` para el rastro, y `rstack:verifier` con los hooks al final.

### Formal antes del TDD

Así como cada cambio pasa por TDD y por CI, cada cambio que toca estados pasa por su modelo. El orden no es negociable: el modelo decide qué puede afirmar el test.

1. El repo declara sus specs y el comando en la clave `verificar formal` de su `## Perfil rstack`: qué herramienta (TLA+ con TLC, o Lean 4), qué archivo, y si corre siempre o solo cuando el cambio toca estados, concurrencia o idempotencia.
2. El worker lo corre **antes** de escribir el test, en el paso 2 de [`issue-worker`](skills/issue-worker/SKILL.md). Si el cambio agrega o cambia estados, extiende la spec con `/statechart` y la commitea primero.
3. Es parte de la condición de salida, y `rstack:verifier` corre el comando sobre el HEAD: una spec que el cambio deja vieja es bloqueante.
4. Un repo sin specs no las inventa en la sesión: el worker lo comenta en el issue y sigue. Crear el modelo es una decisión del repo, y para eso está `create-formal-verification-skill`.

TLC necesita Java y el primer run lo instala con `mise`; Lean 4 necesita `lean` y `lake` en la versión que pinche la spec. Un repo que declara `verificar formal` tiene que tener esa toolchain en la máquina donde corre el worker.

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
claude plugin marketplace add ram4-dev/rstack
claude plugin install rstack@rstack
```

O desde Claude Code: `/plugin marketplace add ram4-dev/rstack` y `/plugin install rstack@rstack`. Reiniciá Claude Code para que aparezcan las skills.

### Si venías del fork `ram4-dev/pstack`

Antes, rstack y pstack eran dos plugins del marketplace `cursor-plugins`. Sacalos antes de instalar este, o Claude ve cada skill dos veces:

```sh
claude plugin uninstall rstack@cursor-plugins
claude plugin uninstall pstack@cursor-plugins
claude plugin marketplace remove cursor-plugins
```

Un repo que los habilitaba en `.claude/settings.json` (`extraKnownMarketplaces.cursor-plugins` y `enabledPlugins`) tiene que pasar a `"rstack": {"source": {"source": "github", "repo": "ram4-dev/rstack"}}` y `"rstack@rstack": true`. `issue-factory install` hace la limpieza de usuario sola.

## Cambiar rstack

1. Editá en una rama y subí `version` en [`.claude-plugin/plugin.json`](.claude-plugin/plugin.json). Claude Code solo ve una actualización si cambia la versión.
2. Validá: `claude plugin validate .`, `node scripts/sync-pstack.mjs --check` y `node --test factory/test/*.test.mjs hooks/test/*.test.mjs`.
3. Abrí la PR: `gh pr create --base main`.
4. Después del merge, en cada máquina:

   ```sh
   claude plugin marketplace update rstack
   claude plugin update rstack@rstack
   ```

   y reiniciá Claude Code.

El texto propio que va dentro de un archivo de upstream (hoy el bloque de verificación formal en `poteto-mode`) se agrega como entrada en `INSERTS` de `scripts/sync-pstack.mjs`, no editando el archivo a mano: el sync lo vuelve a inyectar y `--check` compara contra el resultado con la inyección aplicada.

No edites a mano los archivos de [`pstack.lock.json`](pstack.lock.json): son de upstream y el check de CI falla si cambian.

## Traer cambios de pstack

```sh
git switch -c sync/pstack-$(date +%Y%m%d)
node scripts/sync-pstack.mjs          # o --ref <commit de cursor/plugins>
```

El script copia `harness/pstack/claude-code` de [cursor/plugins](https://github.com/cursor/plugins) (skills, agentes, `docs/`, el README como `docs/pstack-README.md` y la licencia como `LICENSE-pstack`) y renombra solo lo que identifica al plugin: `pstack:` pasa a `rstack:`, y `pstack@cursor-plugins` y el marketplace pasan a `rstack`. El resto del texto queda igual, incluidas las menciones a pstack y `~/.claude/rules/pstack-models.md`, que es el archivo que escribe `/rstack:setup-pstack`. Guarda el commit de upstream y la lista de archivos en `pstack.lock.json`. Si upstream empieza a traer un archivo con el nombre de uno nuestro, se niega y te lo dice.

Después: revisá el diff, subí `version` y abrí la PR como en el paso anterior.

Atribuciones y licencias: [`NOTICE.md`](NOTICE.md).
