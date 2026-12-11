# rstack

[pstack](https://github.com/cursor/plugins/tree/main/pstack) de poteto y nuestro flujo de issues, en un plugin de Claude Code. **rstack no tiene flujo propio:** el agente corre `poteto-mode` y sus playbooks tal como vienen de upstream; rstack agrega cómo partimos el trabajo, la verificación formal antes del TDD, el review adversarial obligatorio y cómo se acepta la PR.

```sh
claude plugin marketplace add ram4-dev/rstack
claude plugin install rstack@rstack
```

## Dónde está cada cosa

| Necesitás | Abrí |
|---|---|
| El flujo completo, con el diagrama | [docs/flujo.svg](docs/flujo.svg) |
| Tomar un issue y llevarlo al merge | [`issue-worker`](skills/issue-worker/SKILL.md) |
| Dimensionar y partir en issues | [`plan-issues`](skills/plan-issues/SKILL.md) |
| Las claves por repo (labels, `verificar`, `verificar formal`, `merge`) | [`perfil.md`](skills/issue-worker/perfil.md) |
| El review adversarial y su veredicto | [`agents/verifier.md`](agents/verifier.md) |
| El despacho en una VM | [`factory/`](factory/README.md) |
| Una VPS con Codex u OpenCode | [`vps/`](vps/README.md) |
| Qué correr en cada rol | [Quién corre qué](#quién-corre-qué) |

## Quién corre qué

**Captain**: en la VM del despacho, con Claude Code. `plan-issues`, `reframe`, `sharpen`, `in-your-own-words` y `factory/`. No corre playbooks, ni TDD, ni verificación formal, ni toca la PR.

**Worker**: la sesión que toma el issue. `issue-worker`, `poteto-mode` con sus playbooks y sus veinte principios, `statechart` antes del TDD, `show-me-your-work` para el rastro, y `rstack:verifier` al final.

## El review adversarial es obligatorio

No depende de que el agente siga la skill. Los hooks del plugin, solo en ramas `agent/issue-*` (las del factory):

- **niegan** abrir la PR, pasarla a lista, ponerle el label de review y mergearla (con `gh`, `gh api` o el tool de PR de T3) si el HEAD actual no tiene un `PASS` de `rstack:verifier`, o si tiene algún `FAIL`;
- **niegan** lanzar el verifier con un modelo que no sea Opus;
- **registran** el veredicto en `.git/rstack/verdicts/<sha>.jsonl` solo si el HEAD es el que revisó, el árbol está limpio y el transcript muestra que todas sus respuestas vinieron de Opus;
- **no dejan cerrar el turno** con la PR abierta y el HEAD sin `PASS`, salvo que el issue esté en `falló`.

`RSTACK_GATE=1` lo activa en cualquier rama y `RSTACK_GATE=0` lo apaga.

## Formal antes del TDD

Cada cambio que toca estados pasa por su modelo antes de tener test, porque el modelo decide qué puede afirmar el test. El repo declara herramienta, archivo y cuándo corre en la clave `verificar formal` de su perfil; el worker lo corre en el paso 2 de [`issue-worker`](skills/issue-worker/SKILL.md) y el verifier lo repite sobre el HEAD. Sin specs declaradas no se inventan en la sesión: se comenta en el issue y se sigue.

TLC necesita Java y lo instala con `mise`; Lean 4 necesita `lean` y `lake` en la versión que pinche la spec.

## Cambiar rstack

1. Editá en una rama y subí `version` en [`.claude-plugin/plugin.json`](.claude-plugin/plugin.json): Claude Code solo ve una actualización si cambia la versión.
2. Validá: `node scripts/sync-pstack.mjs --check`, `node scripts/check-docs.mjs`, `node --test factory/test/*.test.mjs hooks/test/*.test.mjs`.
3. Después del merge, en cada máquina: `claude plugin marketplace update rstack && claude plugin update rstack@rstack`, y reiniciá Claude Code.

Tres trampas que el CI ya no deja pasar:

- **Texto propio dentro de un archivo de upstream** va como entrada en `INSERTS` de [`scripts/sync-pstack.mjs`](scripts/sync-pstack.mjs), no editando el archivo: el sync lo reinyecta y `--check` compara contra el resultado con la inyección aplicada.
- **Lo que no viaja** va en `DROP` del mismo script, y el archivo lo borra el sync. Hoy descarta el README de pstack y las ilustraciones del guide.
- **Skill nueva** necesita frontmatter con `name` igual al directorio y `description`; los links relativos tienen que existir y el repo no trackea capturas ni carpetas de planes. Todo eso lo verifica [`scripts/check-docs.mjs`](scripts/check-docs.mjs).

No edites a mano [`pstack.lock.json`](pstack.lock.json): es la lista de archivos de upstream y el check falla si no coincide.

## Traer cambios de pstack

```sh
git switch -c sync/pstack-$(date +%Y%m%d)
node scripts/sync-pstack.mjs          # o --ref <commit de cursor/plugins>
```

El script copia `harness/pstack/claude-code` de [cursor/plugins](https://github.com/cursor/plugins) y renombra solo lo que identifica al plugin: `pstack:` pasa a `rstack:`, y `pstack@cursor-plugins` y el marketplace pasan a `rstack`. Si upstream empieza a traer un archivo con el nombre de uno nuestro, se niega y te lo dice. Después: revisá el diff, subí `version` y abrí la PR.

Atribuciones y licencias de lo adaptado: [`NOTICE.md`](NOTICE.md).
