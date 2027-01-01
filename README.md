# rstack

Un flujo propio para llevar issues de GitHub desde la idea hasta el merge con agentes, en un solo plugin de Claude Code. Un Captain parte y despacha el trabajo, un worker resuelve cada issue, un verifier independiente intenta romperlo y, si la PR toca UI, un auditor de UI revisa la interfaz en paralelo; el Captain lleva la PR hasta el merge.

Para escribir el código, el worker usa `poteto-mode` y los playbooks de [pstack](https://github.com/cursor/plugins/tree/main/pstack), de poteto, que vienen incluidos. Lo demás es de rstack: los roles, el despacho, el diseño AEL firmado, la verificación formal antes del TDD, el review adversarial obligatorio y cómo se acepta la PR.

La parte de pstack es un fork congelado: el texto adaptado de pstack se edita acá y no se sincroniza con upstream. Atribuciones y licencias en [`NOTICE.md`](NOTICE.md).

```sh
claude plugin marketplace add ram4-dev/rstack
claude plugin install rstack@rstack
```

## El flujo, de un vistazo

<a href="docs/flujo.svg"><img src="docs/flujo.svg" width="100%" alt="Flujo de rstack: el Captain planifica y despacha; el worker prepara, diseña (escribe .ael/, el Architect lo audita y el Captain firma), resuelve con pstack y abre la PR en borrador; el Captain lanza el verifier y, si la PR toca UI, la auditoría de UI en paralelo; pasa la PR a lista y mergea según el perfil"></a>

1. **Planificar:** el Captain parte el problema en issues con criterios de aceptación, complejidad y bloqueos.
2. **Despachar:** toma los issues listos, elige la máquina y abre un worker para cada uno.
3. **Preparar y diseñar:** el worker lee el perfil del repo. Si el Captain pidió diseño, escribe el cambio de `.ael/`, el Architect lo audita y el Captain lo firma.
4. **Resolver:** el worker implementa con pstack, abre la PR en borrador e informa el HEAD.
5. **Review:** un verifier en otra sesión devuelve `PASS` o `FAIL` sobre ese HEAD. Si la PR toca UI, lo decide `scripts/ui-audit.mjs`, un auditor de UI revisa la interfaz en otra sesión y en paralelo sobre el mismo HEAD. El Captain espera a los dos; si hay graves de UI, el mismo verifier, con su revisión cerrada, los confirma o los baja antes del veredicto final. Con `FAIL`, vuelve al worker.
6. **Aceptar:** el Captain pasa la PR a lista y la mergea según el perfil. Si el perfil no define `merge`, la mergea el dueño.

A quién le toca cada paso está en el [reparto de roles](skills/issue-worker/roles.md). Abrí [el diagrama](docs/flujo.svg) para leerlo en grande.

## Dónde está cada cosa

| Necesitás | Abrí |
|---|---|
| El flujo completo, con el diagrama | [docs/flujo.svg](docs/flujo.svg) |
| Quién verifica, quién mergea y a quién se le pregunta | [`roles.md`](skills/issue-worker/roles.md) |
| Resolver un issue y entregar la PR en borrador | [`issue-worker`](skills/issue-worker/SKILL.md) |
| El rol de Captain, de punta a punta | [`captain`](skills/captain/SKILL.md) · [plantillas](skills/captain/plantillas/) |
| Despachar issues: máquina, modelo, worker, verifier, auditoría de UI y fallos | [`issue-dispatch`](skills/issue-dispatch/SKILL.md) |
| Ser Captain en tu plataforma | [Capy](docs/harness/capy.md) · [Pi Roam](docs/harness/pi-roam.md) |
| Dimensionar y partir en issues | [`plan-issues`](skills/plan-issues/SKILL.md) |
| Las claves por repo (labels, `verificar`, `verificar formal`, `UI`, `auditoría de UI`, `merge`) | [`perfil.md`](skills/issue-worker/perfil.md) |
| El review adversarial y su veredicto | [`agents/verifier.md`](agents/verifier.md) |
| La auditoría de UI, sus fuentes fijadas y sus hallazgos | [`agents/ui-auditor.md`](agents/ui-auditor.md) · [`config/ui-audit.json`](config/ui-audit.json) |
| En qué máquinas corre cada rol | [Dónde corre cada rol](#dónde-corre-cada-rol) · [`dispatch.example.json`](config/dispatch.example.json) |
| Los modelos del worker, el verifier, el auditor de UI y el Architect | [`config/models.json`](config/models.json) · [Modelos](#modelos) |
| Grabar la demo de un producto | [`product-demo`](skills/product-demo/SKILL.md) |
| Cuándo un issue pasa por diseño AEL, y quién escribe, audita y firma | [`diseno.md`](skills/issue-worker/diseno.md) |
| Discusión de diseño por proyecto e issue | [Skill de Agent Notifications](skills/agent-notifications/SKILL.md) · [Repositorio](https://github.com/ram4-dev/agent-notifications) |
| Preguntarle al dueño sin frenar la sesión | [MCP de Agent Notifications](mcp/) · [skill](skills/agent-notifications/SKILL.md) |
| Que las suites y los builds de una máquina no la dejen sin memoria | [`heavy-turn`](docs/heavy-turn.md) |
| Una VPS con Codex u OpenCode | [`vps/`](vps/README.md) |
| Publicar un cambio a las máquinas | [`skills/deploy`](skills/deploy/SKILL.md) |
| Medir y acelerar el CI de un repo para el loop del agente | [`fast-ci`](skills/fast-ci/SKILL.md) |
| Usar secretos sin que el agente vea los valores | [`vault-env`](skills/vault-env/SKILL.md) |
| Probar un flujo que pide email o varios usuarios | [`agentmail`](skills/agentmail/SKILL.md) |
| Qué correr en cada rol | [Quién corre qué](#quién-corre-qué) |
| Abrir un issue o mandar una PR | [`CONTRIBUTING.md`](CONTRIBUTING.md) |

## Quién corre qué

rstack funciona siempre con un Captain. Quién decide, verifica, mergea y contesta preguntas está en un solo lugar: [`roles.md`](skills/issue-worker/roles.md). Acá, con qué trabaja cada uno.

**Captain**: un agente persistente por proyecto, en la máquina con rol `captain` y en la plataforma que uses. `captain` es su rol e `issue-dispatch` su operación; además, `plan-issues`, `reframe`, `sharpen` e `in-your-own-words`. No corre playbooks, ni TDD, ni verificación formal, ni escribe código.

**Worker**: la sesión que toma el issue. `issue-worker`, `poteto-mode` con sus playbooks y sus 24 principios, `statechart` antes del TDD y `show-me-your-work` para el rastro. Cuando el flujo pide email o un segundo usuario, `agentmail`. Si el despacho pide diseño, escribe el cambio de `.ael/` antes del código. Termina con la PR en borrador y el HEAD informado.

**Verifier**: una sesión nueva por cada HEAD. [`rstack:verifier`](agents/verifier.md) intenta romper el cambio y devuelve `PASS` o `FAIL`.

**Auditor de UI**: una sesión por PR que toca UI (se repite en un HEAD nuevo solo si el diff agrega una pantalla o un componente), en paralelo con el verifier y sobre el mismo HEAD. [`rstack:ui-auditor`](agents/ui-auditor.md) sigue `interface-review` y `web-design-guidelines`, fijadas en [`config/ui-audit.json`](config/ui-audit.json), entrega hasta 15 hallazgos y termina con el HEAD. No edita, no comenta la PR y no bloquea: sus graves pasan por el verifier.

**Architect**: uno por proyecto, persistente, en la tripulación del Captain. No es otro Captain: no despacha ni planifica. [`rstack:architect`](agents/architect.md) audita cada propuesta de diseño AEL en el chat del issue y responde PASS o CAMBIOS. No escribe spec ni código y no firma; por eso corre en una máquina de workers, lejos de las claves.

## Dónde corre cada rol

rstack no conoce tus máquinas: las declarás vos, fuera del repo, en `~/.config/rstack/dispatch.json` o en la ruta de `RSTACK_DISPATCH`. Copiá [`config/dispatch.example.json`](config/dispatch.example.json) y poné las tuyas.

| Clave | Qué define | Por defecto |
|---|---|---|
| `machines.<nombre>.roles` | Los roles que puede tomar, uno o varios (abajo) | obligatorio |
| `machines.<nombre>.maxSessions` | Cuántas sesiones a la vez, sumando workers, verifiers y auditores de UI | sin límite |
| `minFree.ramGb`, `minFree.diskGb` | RAM y disco libres que tiene que tener una máquina para recibir un worker, un verifier o un auditor de UI | RAM: `1` hasta 8 GB y `1.5` desde ahí. Disco: `3`. Con `0`, sin mínimo |
| `max.swapPercent`, `max.cpuWaitPercent` | Swap usado y tiempo esperando CPU en el último minuto, en %, para que siga recibiendo. El swap cuenta solo si además queda poca RAM. Los mira el balanceador de Pi Roam | `50` y `60` |
| `machines.<nombre>.minFree`, `machines.<nombre>.max` | Lo mismo, para esa máquina sola | los generales |
| `queue.hours`, `queue.pauseSeconds` | Cuánto espera en la cola una sesión sin lugar y cuánto pasa entre una que se abre y la siguiente. Solo en Pi Roam | `24` y `60` |
| `verifier.separateMachine` | Si el verifier y el auditor de UI van en otra máquina que el worker | `false` |
| `repos.<owner/nombre>` | Las únicas máquinas `worker`, `verifier` y `validation` que usa ese repo, cada una con la complejidad máxima que toma: `low`, `medium` o `high` | las de `*/*` o, si no está, todas, hasta `high` |
| `repos.*/*` | Lo mismo para todo lo demás: los repos sin línea propia y el trabajo que no nombra ninguno. Una máquina que queda afuera de `*/*` es solo para los repos que la nombran | sin límite |

Los roles:

- `captain`: donde viven los Captains y su clave de diseño.
- `worker`: las sesiones que toman un issue.
- `verifier`: las sesiones que hacen el review adversarial, siempre aparte de la del worker. El auditor de UI usa este rol para elegir máquina y cuenta igual en el cupo.
- `validation`: una máquina con algo que las demás no tienen, como una pantalla, para probar de verdad. Si es su único rol, ahí no caen ni workers, ni verifiers, ni auditores de UI.

```sh
node scripts/dispatch-config.mjs --check                                                  # valida y avisa
node scripts/dispatch-config.mjs --role worker --repo acme/tienda --complexity medium     # candidatas, en JSON
node scripts/dispatch-config.mjs --role verifier --repo acme/tienda --complexity medium --worker taller
node scripts/machine-load.mjs --role worker --repo acme/tienda --sessions taller=2,galpon=0,altillo=0   # las mide y las ordena
```

`dispatch-config` dice qué máquinas pueden. `machine-load` las mide por `ssh`, con el nombre de la config como alias, y descarta las que no llegan al mínimo o están en su tope. El Captain cuenta las sesiones, elige y abre: [`issue-dispatch`](skills/issue-dispatch/SKILL.md#2-elegir-la-máquina). En Pi Roam no hace falta: el balanceador lee la misma config, cuenta, mide y [elige la máquina](docs/harness/pi-roam.md#abrir).

La regla que no cambia con la config: la clave privada de diseño vive en la máquina de los Captains y en la del dueño, nunca donde pueda leerla un worker o el Architect. Si tenés una sola máquina podés darle todos los roles, pero `--check` te avisa que esa separación se pierde. Cómo guardarla está en [Dónde vive la clave privada](#dónde-vive-la-clave-privada).

## Modelos

[`config/models.json`](config/models.json) es la única fuente: `implementation` para el worker y sus delegados, `verifier` (para el verifier y el auditor de UI) y `architect`. `reasoning_mode: null` quiere decir que no se pasa esfuerzo. La complejidad de un issue decide en qué máquina corre, no con qué modelo, y cuando un proveedor llega a su límite [se espera el reset](skills/issue-dispatch/SKILL.md#límites-de-uso).

El verifier de Claude Code usa Opus por defecto. Consultá [la política del hook](#lo-que-frenan-los-hooks) antes de elegir otro modelo.

## Preguntar sin frenar la sesión

Una sesión desatendida no puede quedarse esperando a una persona. Cuando un worker llega a una decisión de producto, a un dato que solo tiene el dueño o a un permiso, le pregunta a su Captain y sigue con todo lo que no depende de la respuesta. Si la decisión es del dueño, el Captain se la lleva por el medio de su plataforma ([adaptadores](skills/captain/SKILL.md#operaciones-de-la-plataforma)). Uno de esos medios es **[Agent Notifications](https://github.com/ram4-dev/agent-notifications)**.

El MCP viaja con el plugin y con el sync de las VPS: no hay que clonar ni compilar nada en la máquina.

- `ask` deja la pregunta en la bandeja con proyecto, contexto, opciones y prioridad. Vuelve al instante con un id.
- `check_answers` trae las respuestas nuevas y las marca entregadas; `wait_answer` existe solo para cuando de verdad no hay nada más que hacer.
- `wake` avisa cuando la respuesta llega: `capy:<thread>`, un webhook, o `claude:`/`codex:`/`opencode:` si hay un `an watch` en la máquina.
- `chat_list`, `chat_read` y `chat_post` son la conversación de diseño por issue. Es información, no autorización: un PASS leído ahí no habilita implementar.
- Los agentes que no hablan MCP, como un thread de Capy o el Architect, usan el CLI: el sync lo deja en `~/.local/bin/an` y toma la clave de `AN_AGENT` igual que el MCP.

El dueño responde desde el celular, sin terminal. Lo que bloquea aparece primero, y cada pregunta conserva el contexto y los gráficos que la explican.

Cada sesión usa la clave de su agente (`~/.config/agent-notifications/<agente>.key`, permisos 600). Las claves se crean y se revocan desde la app; no van al repo.

## Agent Notifications del Captain

Los Captains viven en [la máquina con rol `captain`](#dónde-corre-cada-rol) y cada uno tiene su propia identidad: la clave `captain-<proyecto>` y el CLI `an`. El setup base es [`scripts/captain-setup.mjs`](scripts/captain-setup.mjs), y se corre en esa máquina:

```sh
vault-env run --names AN_OWNER_KEY -- node scripts/captain-setup.mjs --project r4code --thread <thread id>
vault-env run --names AN_OWNER_KEY -- node scripts/captain-setup.mjs --project r4code --check
```

Instala o actualiza `~/.aiglobal/mcp` y `~/.local/bin/an`, crea o rota la clave del Captain en `~/.config/agent-notifications/captain-<proyecto>.key` (600) sin mostrarla, lo habilita en el chat del proyecto y deja configurados los MCP de Claude Code, Codex y OpenCode con las claves `claude-<host>`, `codex-<host>` y `opencode-<host>`. Es idempotente. El Captain usa siempre `AN_AGENT=captain-<proyecto> ~/.local/bin/an`; una decisión, permiso, secreto o aprobación que necesita al dueño va por `ask` con `--context` y `--wake capy:<thread id>` (y al menos dos `--option` si es una decisión), no solo por el chat.

`--thread` y `--wake capy:` son para Capy. En Pi Roam el Captain le pregunta al dueño con [la herramienta de la plataforma](docs/harness/pi-roam.md), y la respuesta le llega a su conversación.

`<host>` sale de `--host`; si no, de la config cuando hay una sola máquina `captain`; si no, del hostname corto. Si la máquina ya tiene claves, dale en la config el nombre con el que se crearon: con otro nombre, el setup crea claves nuevas y reemplaza las que están en uso. `--check` muestra qué nombre va a usar, sin escribir.

## El review adversarial es obligatorio

Ninguna PR de un issue pasa a lista ni se mergea sin el `PASS` de un verifier independiente sobre su HEAD actual. Lo lanza el Captain, en una sesión con contexto limpio; quién hace cada paso está en [`roles.md`](skills/issue-worker/roles.md) y cómo, en [`issue-dispatch`](skills/issue-dispatch/SKILL.md#5-verificar).

Si la PR toca UI web, lo decide [`scripts/ui-audit.mjs`](scripts/ui-audit.mjs) y corre una auditoría de UI en otra sesión, en paralelo y sobre el mismo HEAD; corre una vez por PR y solo se repite en un HEAD nuevo si el diff agrega una pantalla o un componente. Sus graves pasan por el mismo verifier después de que cerró su revisión. Con `auditoría de UI: aviso` (el valor por defecto, y lo que vale si falta la clave), un grave confirmado se informa y no frena; con `frena`, es bloqueante. Si la auditoría falla —también si responde `SIN AUDITORÍA`—, se reintenta una vez en una sesión nueva; si vuelve a fallar, vale el veredicto del verifier y la PR dice «sin auditoría de UI» ([detalle](skills/issue-dispatch/SKILL.md#5-verificar)). Si `ui-audit.mjs` sale con error, se corrige la causa y se corre otra vez; si sigue, se pregunta al dueño y la PR no pasa a lista mientras tanto. La PR no pasa a lista sin la auditoría o sin decir por qué no la tuvo.

El CI se mira dos veces: para pasar a lista alcanzan los checks que corren en borrador, y para mergear hacen falta todos los requeridos. Los que no pueden dar verde en un borrador se declaran en `checks solo en lista` del [perfil](skills/issue-worker/perfil.md).

El `PASS` lo sostiene el flujo: el veredicto ocurre en otra sesión, muchas veces en otra máquina, y ningún hook local puede comprobarlo. En Pi Roam, además, GitHub lo puede exigir con un [check obligatorio](docs/harness/pi-roam.md#el-veredicto-en-github). En otras plataformas todavía no está.

### Lo que frenan los hooks

Los del plugin corren en Claude Code, en la máquina de la sesión, y solo en ramas `agent/issue-*`:

- **dejan** abrir la PR solo en borrador: `gh pr create --draft …`, con `--draft` primero, o la herramienta de PR del agente con `draft: true`;
- **niegan** pasarla a lista, ponerle el label de review y mergearla (con `gh`, `gh api` o la herramienta de PR) si en ese checkout el HEAD actual no tiene un `PASS` de `rstack:verifier`, o si tiene algún `FAIL`. Con el verifier en otra sesión nunca lo tiene, y está bien: eso le toca al Captain;
- **niegan** lanzar `rstack:verifier` como subagente con un modelo ajeno a la política local del verifier (Opus por defecto);
- **registran** el veredicto de un verifier que corre como subagente, en `.git/rstack/verdicts/<sha>.jsonl`, solo si el HEAD es el que revisó, el árbol está limpio y hay modelos registrados en la transcripción y todos están autorizados;
- **frenan una vez el cierre del turno** si la PR está abierta fuera de borrador y el HEAD no tiene `PASS`, salvo que el issue esté en `falló`. Con un borrador, el turno cierra.

Opus siempre está autorizado. El entorno de confianza que inicia Claude Code puede habilitar Sonnet, Haiku y Fable con `RSTACK_CLAUDE_VERIFIER_MODELS`. Separá con comas el alias que recibe Agent o Task y el ID exacto de la transcripción, por ejemplo `fable,claude-fable-5-2`. Cada entrada se autoriza por separado. Si usás Bedrock, incluí el ID completo con su prefijo. El hook comprueba el formato de los alias e IDs de Claude e ignora otras familias, sin consultar el catálogo del proveedor.

Son una ayuda contra el descuido, no una garantía: un comando escrito de otra forma los esquiva. `RSTACK_GATE=1` los activa en cualquier rama y `RSTACK_GATE=0` los apaga.

## El spec de AEL lo acepta el diseño, y se nota

En un repo con `.ael/`, el Captain decide al despachar si un issue pasa por diseño. Si pasa, el worker escribe el cambio de `.ael/` antes del código, el Architect lo audita en el chat del issue y el Captain confirma esa versión y la firma. El criterio y la secuencia están en [`diseno.md`](skills/issue-worker/diseno.md); lo que sigue es cómo la firma hace que nadie se saltee ese paso.

Aceptar un cambio de spec no es una edición más: es el acto que borra la regla que alguien acaba de romper. Los cuatro comandos que aceptan son `ael check --yes`, `ael lock`, `AEL_ARCHITECT=1` y `git -c ael.architect=true commit`, y ninguno se gatea por rama ni por nombre de agente: un agente puede escribir una rama y puede decir cómo se llama. Se gatean por firma.

- `.rstack/ael/allowed_signers` tiene las claves públicas del rol de diseño, y viaja en el repo.
- La privada vive donde no llega un worker ni el Architect: `~/.ssh/ael_design`, o la ruta en `RSTACK_DESIGN_KEY` para el entorno de diseño.
- `node hooks/ael-accept.mjs sign --base origin/main` firma el hash del contenido de `.ael/` y escribe `accept.json` y `accept.json.sig`. El recibo se commitea con el cambio de spec. Guarda también de qué `.ael/` partía la base: así el recibo vale para ese cambio y no sirve para reinstalar un estado viejo con otro punto de partida.
- Antes de dejar pasar cualquiera de los cuatro comandos, el hook verifica esa firma contra el `.ael/` que hay en disco. Si alguien editó el spec después de firmar, el hash no cierra y no pasa.
- En CI, como el recibo está commiteado, el verificador de **la base** (`git show <merge base>:.rstack/ael/verify.mjs`) corre como paso obligatorio con `--base <merge base>`: un PR no puede editar el verificador que lo juzga. Verifica contra el `allowed_signers` de la base, no contra el del PR: agregarse una clave en el mismo PR no alcanza para firmar, y si la lista cambia el spec tiene que cambiar con una firma que la base ya confiaba. Si el `.ael/` cambió respecto de la base, el recibo tiene que haber sido firmado partiendo de ese mismo `.ael/`.
- El diff del PR se corre con `ael diff --fail-on-breaking`. Si marca un cambio que rompe el spec, no bloquea cuando la aceptación firmada lo cubre: queda en el resumen para que lo revise el dueño.

La aceptación no necesita ramas propias ni un merge que la publique: es un artefacto firmado que viaja con el cambio, y la identidad de quien acepta está en la clave, no en una etiqueta.

Lo único que no se puede saltear es el paso de CI. El hook es local y se puede esquivar escribiendo el comando de otra forma; la firma no, porque la valida una pública y el worker no tiene la privada.

### Poner un repo en marcha

Tres pasos, una vez por repo:

1. **Los archivos y las claves**, con [`ael-setup`](#archivos-y-claves-ael-setup).
2. **El chat de diseño**: la clave `chat de diseño` en el [perfil](skills/issue-worker/perfil.md) del repo, y las identidades que publican habilitadas para ese proyecto. No alcanza con el Architect: los que publican la propuesta son los workers (`claude-*`, `codex-*`, `opencode-*`), y sin membresía el chat les responde 403. `architect-setup` hace las dos cosas: habilita al Architect y a todas esas claves, y agrega la fila del perfil si falta.
3. **El Architect del proyecto**, con [`architect-setup`](#el-architect-architect-setup). Es una sesión de la tripulación del Captain, no otro Captain. Si el proyecto ya tiene uno, el repo nuevo lo comparte y el script lo deja como está.

#### Archivos y claves: `ael-setup`

```sh
node scripts/ael-setup.mjs                                   # tu clave de ~/.ssh/ael_design y nada más
node scripts/ael-setup.mjs --signer rama=~/.ssh/ael_design.pub --signer captain-tp=./captain-tp.pub
node scripts/ael-setup.mjs --generate rama                   # crea la privada si no existe
node scripts/ael-setup.mjs --generate rama --generate captain-tp=~/.ssh/ael_design.tp
                                                             # una clave por firmante, cada una con su principal
node scripts/ael-setup.mjs --check                           # audita sin escribir; sale 1 si falta algo
```

Deja `.ael/` con `ael setup`, `.rstack/ael/allowed_signers` con los firmantes, el pre-commit de AEL y el gate de CI: `.github/workflows/ael.yml`, que verifica la firma, corre `ael check --yes --strict` contra el merge base y suma `ael diff --fail-on-breaking` al resumen. También escribe `.rstack/ael/verify.mjs` en el repo, así el gate del CI sigue en pie aunque rstack no esté instalado en el runner.

Si el repo formatea o lintea todo su árbol, dejá `.rstack/**` fuera de esas reglas: `verify.mjs` lo escribe este setup y r4code, por ejemplo, lo excluye de `fmt` y `lint` en su `vite.config.ts`.

El pre-commit que instala AEL lo invoca desde el `PATH`, así que `ael` tiene que estar instalado global (`npm i -g @0xff-ai/ael@0.2.0`) en la máquina que commitea; corrido con `npx` el hook no encuentra el binario y el commit falla.

`--generate` acepta `principal` o `principal=<ruta>`, así que podés crear en una sola pasada la clave tuya y una por cada Captain (`captain-tp=~/.ssh/ael_design.tp`), cada una con su propio principal en `allowed_signers`. Con `--signer` registrás públicas que ya existen en otra máquina.

Es idempotente: lo que ya está bien no se toca y no pisa config ajena. Lo único que no hace es guardar tu passphrase ni llevarte las privadas a otra máquina; eso queda en tus manos una vez por máquina.

#### El Architect: `architect-setup`

[`scripts/architect-setup.mjs`](scripts/architect-setup.mjs) usa la API de Capy. En Pi Roam no sirve: el Captain [abre al Architect con `start`](docs/harness/pi-roam.md#diferencias), y su clave y su lugar en el chat los crea el dueño desde la app de Agent Notifications.

```sh
node scripts/architect-setup.mjs --project r4code --captain "R4 Manager" --device-id <machine id> --ssh ovh-agents
node scripts/architect-setup.mjs … --check   # audita sin escribir
```

Crea la clave `architect-<proyecto>` en Agent Notifications y la escribe en la VPS sin mostrarla, la habilita en el chat del proyecto, abre el hilo de registro `rstack/architect#1` y crea el thread en la tripulación con el brief de [`agents/architect.md`](agents/architect.md). Si el thread está archivado, lo reactiva; con `--thread <id>` adopta uno que ya existe. Correrlo dos veces no crea dos Architects.

Si el perfil del repo (`docs/issue-workflow.md` › `## Perfil rstack`) no declara `chat de diseño`, lo agrega. Las claves salen del entorno o del vault, si `vault-env` responde: pide solo las que faltan (`CAPY_API_KEY` y `AN_OWNER_KEY`) y nunca las muestra. Por eso lo puede correr un agente solo, sin que nadie le pase un secreto. Dónde guarda cada cosa está en [`diseno.md`](skills/issue-worker/diseno.md#el-architect-del-proyecto).

### Cada repo tiene sus claves

rstack trae los comandos y las reglas, no las identidades. Cada repo que adopta AEL tiene su `.rstack/ael/allowed_signers` con sus firmantes, su recibo y sus claves: podés tener una clave por repo, una por equipo, o una sola para todos, y rotarlas sin tocar rstack. El repo donde corrés el comando es el que manda, y no hay estado global.

El recibo también lleva el remoto del repo donde se firmó, así que una aceptación no sirve en otro repo aunque el `.ael/` sea idéntico.

### Que la privada no esté al alcance del worker se verifica

Ningún software puede saber quién tiene una clave: eso se resuelve donde vive. Lo que sí se puede es comprobarlo, y para eso está el audit, que enumera las claves privadas alcanzables desde este entorno y las cruza con `allowed_signers`:

```sh
node hooks/ael-accept.mjs audit --expect absent     # en el worker: falla si puede firmar
node hooks/ael-accept.mjs audit --expect present    # en la máquina de diseño
```

El worker lo corre como preflight (paso 0 de `issue-worker`) y la provisión de la máquina puede exigirlo antes de arrancar. Si dice que puede firmar, la separación es de mentira: la privada está en el mismo usuario o en la misma máquina.

## Dónde vive la clave privada

Tres niveles, de menor a mayor garantía:

- **Archivo**: `~/.ssh/ael_design` con permisos 600. Simple, y cualquier proceso del mismo usuario puede leerla.
- **Agente SSH**: la privada vive en `ssh-agent`, el llavero de macOS o 1Password, y se firma con `ssh-keygen -Y sign -f ~/.ssh/ael_design.pub`. Con passphrase, la clave se desbloquea una vez por sesión con `ssh-add` y el agente firma sin verla.
- **Hardware**: `ssh-keygen -t ed25519-sk` con una llave física. La privada nunca existe fuera del token y cada firma pide un toque.

La privada vive en [la máquina de los Captains](#dónde-corre-cada-rol) y en la del dueño, y en ningún otro lado: una máquina de workers no tiene ninguna. No se copia de una a otra: cada una tiene la suya, y lo que viaja para registrarla es la pública. `allowed_signers` lista las dos, cada una con su principal (por ejemplo, `rama` para el dueño y `captain-<proyecto>` para el Captain), así que cualquiera de los dos acepta un cambio de spec y el recibo dice cuál fue.

Para rotar, no borres la línea: vencé la clave vieja con `valid-before="AAAA-MM-DD"` en `allowed_signers`, porque borrarla invalida también los recibos ya commiteados.

## Formal antes del TDD

Cada cambio que toca estados pasa por su modelo antes de tener test, porque el modelo decide qué puede afirmar el test. El repo declara herramienta, archivo y cuándo corre en la clave `verificar formal` de su perfil; el worker lo corre en el paso 2 de [`issue-worker`](skills/issue-worker/SKILL.md) y el verifier lo repite sobre el HEAD. Sin specs declaradas no se inventan en la sesión: se comenta en el issue y se sigue.

TLC necesita Java y lo instala con `mise`; Lean 4 necesita `lean` y `lake` en la versión que pinche la spec.

## Cambiar rstack

1. Editá en una rama y validá con Node 22, el del CI:

   ```sh
   node scripts/check-docs.mjs
   npm install --no-save fast-check@4.5.3   # lo piden los tests de las skills
   node --disable-warning=ExperimentalWarning --test skills/*/scripts/test/*.test.ts
   node --test hooks/test/*.test.mjs scripts/test/*.test.mjs
   claude plugin validate .                 # no corre en el CI
   ```

2. Abrí la PR. `main` no acepta pushes directos: el ruleset exige PR. GitHub no deja mergear una hasta que el check `test` del CI esté en verde. Si el PR toca el enforcement (`hooks/`, `scripts/ael-*.mjs`, `scripts/architect-setup.mjs`, `scripts/architect.mjs`, `scripts/release.mjs`, `vps/sync.sh` o `.github/workflows/`), lo mergea el dueño y no un agente: esos archivos son lo que hace cumplir el flujo y llegan a todas las VPS. La release que publica cambios así espera que el dueño la confirme.
3. Publicar es automático: al mergear un `feat` o un `fix`, el workflow [`Release`](.github/workflows/release.yml) crea el tag y mueve el canal `vps-live`, y las VPS lo toman solas. Qué espera confirmación y cómo se frena está en [CONTRIBUTING](CONTRIBUTING.md#cómo-se-publica).

`vps-live` está protegida: solo la mueve ese workflow, con la clave `RELEASE_KEY` del entorno `release`. Un push directo se rechaza, también con la cuenta del dueño.

El procedimiento completo está en la skill [`deploy`](skills/deploy/SKILL.md).

Las convenciones las verifica [`scripts/check-docs.mjs`](scripts/check-docs.mjs) en CI, no este documento: frontmatter de cada skill (`name` igual al directorio y `description`), links relativos que resuelven, la config de [`vps/`](vps/README.md) sin nombres inexistentes, nada de capturas ni carpetas de planes, y la atribución a pstack en su lugar.
