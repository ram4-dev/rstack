# rstack

Un fork de [pstack](https://github.com/cursor/plugins/tree/main/pstack) de poteto con nuestro flujo de issues, en un solo plugin de Claude Code. **rstack no tiene flujo propio:** el agente corre `poteto-mode` y sus playbooks. rstack agrega cómo partimos el trabajo, la verificación formal antes del TDD, el review adversarial obligatorio y cómo se acepta la PR.

Es un fork congelado: el texto adaptado de pstack se edita acá y no se sincroniza con upstream. Atribuciones y licencias en [`NOTICE.md`](NOTICE.md).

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
| Publicar un cambio a las máquinas | [`skills/deploy`](skills/deploy/SKILL.md) |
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

## El spec de AEL lo acepta el diseño

En un repo con `.ael/`, aceptar un cambio de spec no es una edición más: es el acto que borra la regla que alguien acaba de romper. Los hooks lo reservan al rol de diseño, solo en ramas `agent/issue-*`:

- **niegan** `ael check --yes`, `ael lock`, `AEL_ARCHITECT=1` y `git -c ael.architect=true commit` (con `ael`, su ruta o `npx`), porque los cuatro aceptan un cambio bajo `.ael/`;
- el rol sale del espacio de ramas: `agent/issue-*` es implementación y review, cualquier otra es diseño. Un hook no ve el nombre del agente, así que la rama es la única señal que no se puede declarar desde el propio comando;
- el worker que necesita un cambio de spec para y devuelve el issue: el diseño lo acepta en una rama `spec/*` o en la principal, y el worker rebasea.

Un hook no impide que un comando se escriba de otra forma. Lo que impide que un debilitamiento entre es `ael diff --fail-on-breaking` como check requerido en CI, sobre el merge base; el hook saca el camino accidental, que es el que ocurre en la práctica.

## Formal antes del TDD

Cada cambio que toca estados pasa por su modelo antes de tener test, porque el modelo decide qué puede afirmar el test. El repo declara herramienta, archivo y cuándo corre en la clave `verificar formal` de su perfil; el worker lo corre en el paso 2 de [`issue-worker`](skills/issue-worker/SKILL.md) y el verifier lo repite sobre el HEAD. Sin specs declaradas no se inventan en la sesión: se comenta en el issue y se sigue.

TLC necesita Java y lo instala con `mise`; Lean 4 necesita `lean` y `lake` en la versión que pinche la spec.

## Cambiar rstack

1. Editá en una rama y validá: `node scripts/check-docs.mjs`, `node --test factory/test/*.test.mjs hooks/test/*.test.mjs` y `claude plugin validate .`.
2. Abrí la PR. `main` no acepta pushes directos: el ruleset exige PR, y el CI no deja pasar una que rompa los checks.
3. Para publicar, `node scripts/release.mjs`: sube la versión, crea `release/vX.Y.Z` y abre el PR. Al mergearlo, el workflow [`Release`](.github/workflows/release.yml) taggea el HEAD y mueve el canal `vps-live`, y las VPS lo toman solas. Un PR común no publica nada.

El procedimiento completo está en la skill [`deploy`](skills/deploy/SKILL.md).

Las convenciones las verifica [`scripts/check-docs.mjs`](scripts/check-docs.mjs) en CI, no este documento: frontmatter de cada skill (`name` igual al directorio y `description`), links relativos que resuelven, la config de [`vps/`](vps/README.md) sin nombres inexistentes, nada de capturas ni carpetas de planes, y la atribución a pstack en su lugar.
