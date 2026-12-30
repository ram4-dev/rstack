# El contrato de RStack Factory, versión 1

La factory decide qué sigue en cada orden de trabajo. No abre sesiones, no toca un repo ni le escribe a nadie: se lo pide a **adaptadores**, y ellos le cuentan qué pasó. Este contrato es lo que se dicen. Viaja en JSON, un mensaje por línea.

```text
 cliente ──── pedido ────►┌──────┐ ── sellado ──►┌────────┐
                          │ host │               │ núcleo │
 adaptador ◄── comando ───│      │◄── comandos ──│        │
           ─── evento ───►└──────┘ ── sellado ──►└────────┘
```

El **host** lleva y trae, y pone en cada mensaje quién lo mandó. El **núcleo** decide.

| Dónde | Qué hay |
|---|---|
| [`adapters/protocol.ts`](../adapters/protocol.ts) y [`factory/protocol.blood`](../factory/protocol.blood) | Las mismas formas en TypeScript y en Blood |
| `wire.ts` y `wire.blood`, al lado | Leer y escribir una línea |
| `rules.ts` y `rules.blood`, al lado | Qué se acepta y de quién |
| [`casos/`](casos/) | Los casos que corren los dos lenguajes |

## Los siete puertos

Un puerto es un grupo de comandos y eventos con su propia versión. Un adaptador puede tener varios.

| Puerto | Se le pide | Cuenta |
|---|---|---|
| `execution` | Crear una sesión, enviarle un turno, mirarlo, cancelarlo, archivarla | Cómo salió cada cosa, y avisos de un turno |
| `machines` | Mirar las máquinas | Cuáles hay, su medición y qué sesiones tienen |
| `scm` | Leer un issue, un cambio o las reglas de una rama; comentar, poner labels, pasar a lista | Lo que leyó, o si lo hizo |
| `checks` | Publicar en un commit lo que la factory decidió | Si salió, y qué había antes |
| `human` | Preguntar, avisar, retirar una pregunta | Si llegó, y quién contestó qué |
| `usage` | Nada | Cuánto queda de cada límite de uso |
| `triggers` | Nada | El paso del tiempo y otros disparadores |

`scm` y `checks` van separados porque usan credenciales distintas: quien lee issues no tiene por qué poder publicar un veredicto.

## El saludo

El adaptador empieza con `hello`: qué puertos tiene, en qué versión, con qué **capacidades** y con qué **hechos**. Una capacidad es algo opcional que sabe hacer. Los hechos dicen qué se le puede creer tras un corte:

- **`remembers`**: anota cada comando antes de empezarlo y su resultado al terminar, y no lo pierde.
- **`idempotent`**: qué comandos, repetidos con el mismo id, entran una sola vez.
- **`shared_epoch`**: guarda la mayor época que vio donde la ven todos los hosts que lo usan. Sin eso nada frena a un host viejo, y el adaptador solo sirve para pruebas.

La respuesta es `welcome`, o `refused` con la lista de lo que falta: `["execution/1:archive", "human/1"]`. Cuentan solo los puertos que declaró **y** que la configuración le permite.

Lo que rompe sube el primer número de la versión, solo en ese puerto. Lo que se agrega sube el segundo, y se actualiza primero el host: un adaptador más nuevo que él no entra.

## El sobre

Todo comando lleva:

- **`command_id`**. Se repite con el mismo hasta que un evento lo cierra, y ese evento lo nombra.
- **`again`**: ya se mandó antes, o pudo haberse mandado. Al repetir cambian solo esto y la época.
- **`host_epoch`**, un número que crece con cada host. Con uno menor al último que vio, el adaptador no empieza nada: así un host viejo no puede seguir mandando.
- **`expires_at_ms`**. Desde ese momento ya no se empieza.

La respuesta es una de tres:

- **`done`**: pasó.
- **`none`**: consta que no pasó, y ese comando ya no va a empezar.
- **`unknown`**: no se sabe. No cierra nada.

**Primero se anota, después se manda.** Quien manda anota el comando y que va a mandarlo; recién entonces lo manda. Si se corta en el medio, al volver lo repite con `again: true`. Al revés, el que sigue no sabe que salió: puede mandarlo como nuevo, y se hace dos veces, o usar ese id para otra cosa. El mismo id con otro contenido es un error de los dos lados.

```json
{"type":"command","v":1,"command_id":"c7","again":false,"host_epoch":3,"expires_at_ms":1790000000000,"command":{"type":"issue.read","repo":"acme/demo","number":12}}
{"type":"event","v":1,"event_id":"e9","host_epoch":3,"at_ms":1789999990000,"event":{"type":"issue.seen","command_id":"c7","result":{"effect":"unknown","detail":"se cortó la red"}}}
```

- **Un campo desconocido se rechaza**, igual que uno que falta. Lo que un tercero quiera agregar va en `ext`, que no se mira. Se garantiza su valor, no su escritura: puede cambiar el orden de las claves, y `1.0` puede volver como `1`. Un número que perdería cifras se rechaza: va como texto.
- **`null` es «no se sabe» o «no hay»**, nunca cero ni vacío. `occupancy: null` es que no se sabe qué hay en esa máquina; `[]`, que consta que no hay nada. En una medición, cada dato que la máquina no diga es `null`; qué hace el placement con eso se decide en [#96](https://github.com/ram4-dev/rstack/issues/96).
- **Los números son enteros desde 0.** `_milli` son milésimas: `ram_gb_milli: 1500` es 1,5 GB. `_micro` son millonésimas.

## Qué contesta un adaptador

Los mensajes se pierden, se repiten y llegan en cualquier orden: la primera copia puede llegar última. Vencer, o venir de un host viejo, **solo impide empezar**; no dice nada de lo que pasó antes. Por eso, sin memoria nunca se contesta `none` por algo del momento (época, vencimiento, lugar, permiso), sino `unknown`.

| Le llega | Con memoria | Sin memoria, idempotente | Sin memoria |
|---|---|---|---|
| **Antes de empezar** | Lo hace | Lo hace | Lo hace |
| **Empezado y sin respuesta** | Busca cómo salió: `done` o `unknown`. Si es idempotente, lo hace otra vez | Lo hace otra vez | `unknown` |
| **Terminado y sin respuesta** | El mismo resultado | Lo hace otra vez | `unknown` |
| **Repetido, y la primera vez no llegó** | Lo hace | Lo hace | `unknown` |
| **Repetido y vencido** | No empezó: `none`. Empezó: lo busca. Terminó: el mismo resultado | `unknown` | `unknown` |
| **Repetido por un host nuevo** | Como repetido, según lo que anotó | Lo hace otra vez | `unknown` |
| **Repetido por un host viejo** | Como vencido | `unknown` | `unknown` |
| **La primera copia llega última, vencida o de un host viejo** | Como vencido | `unknown` | `unknown` |

- **Vale para los que cambian algo.** Los que no hacen daño si se repiten (`session.archive`, `human.ask`, `human.notify`, `human.withdraw`) cuentan como idempotentes en todos.
- **Los que solo miran** (`turn.inspect`, `machines.observe`, `issue.read`, `comment.read`, `change.read`, `branch.read`) se hacen siempre de nuevo. Si vencieron, `none`: mirar no cambia nada, así que es verdad.
- **Lo que no sabe hacer** (`unsupported`) o no es suyo (`invalid`) es `none` para todos: daría lo mismo en cualquier momento.
- **Con memoria, un `none` también se anota,** y ese comando no empieza nunca más. Si ya había empezado antes, no poder ahora es `unknown`, no `none`.
- **De a uno por `command_id`.** Mira y anota en un solo paso. Si todavía está en eso, contesta al terminar.

Cada celda, para cada comando, tiene su caso en [`entregas.ndjson`](casos/entregas.ndjson). Si alguien miente y llegan un `done` y un `none` del mismo comando, vale el `done`, en cualquier orden, y se avisa.

**Cómo se sale de un `unknown`.** Hasta que venza, se repite el mismo comando. Una vez vencido ya no puede empezar, y entonces:

| Comando | Salida |
|---|---|
| `session.create` | → Mandar otro, si crear es `inert`: la primera sesión, si aparece, se limpia. Si es `starts_work`, → una persona |
| `turn.submit`, `turn.cancel` | → Mirar con `turn.inspect` |
| `issue.comment` | → Buscarlo por su marca con `comment.read` |
| `issue.label` | → Mirar con `issue.read` |
| `change.ready`, `check.publish` | → Mirar con `change.read` |
| `session.archive`, `human.ask`, `human.notify`, `human.withdraw` | → Mandar otro. Con el mismo `question_id` es la misma pregunta; un aviso puede llegar dos veces |

Mirar antes de que venza no alcanza: podría empezar después. Y un adaptador no contesta que algo no está mientras todavía lo está haciendo.

**Cómo está un turno** tiene una sola respuesta para cada situación:

| Qué pasa | Respuesta |
|---|---|
| Consta que el envío no entró, y ya no puede entrar | `done` con `absent` |
| Entró, o pudo haber entrado, y la sesión ya no se puede leer | `done` con `unreachable` |
| No se pudo preguntar; más tarde quizá sí | `unknown` |

## Quién puede qué

Nadie dice quién es: lo pone el host. La época vigente, los puertos permitidos y qué sesión es de qué intento también los sabe él, y no los toma de un mensaje.

Un adaptador solo puede mandar eventos de los puertos que declaró y tiene permitidos, sobre sesiones y máquinas suyas, y contestar comandos que se le mandaron a él. No puede anunciar un turno de otro intento. Tampoco dar un dato que no declaró que sabe dar: eso va en `null`.

Los clientes piden por otro canal, con otro tipo de mensaje.

| Pedido | Persona | Agente | Intento |
|---|---|---|---|
| `order.submit`, `order.cancel` | sí | sí | no |
| `order.resume`: seguir una orden bloqueada | sí | no | no |
| `scope.set`: quién manda en un repo | sí | no | no |
| `placement.request`, `placement.release` | sí | sí | no |
| Contestar una pregunta `decision` | sí | sí | no |
| Contestar una `blocked` | sí | no | no |
| Contestar un `grant`, que es dar un permiso | sí | no | no |

Las dos que solo contesta una persona exigen un adaptador que compruebe quién contesta (`human/1:grant`).

Un **agente** usa la factory desde afuera. Un **intento** es un agente que abrió la factory para una orden: hace su trabajo y no pide nada.

## Decisiones

- **Una respuesta tardía no se confunde.** Si se creó otra sesión ante la duda y después aparece la primera, da `lost`: es una sesión para limpiar. Si esa sesión ya se había aceptado, da `late`: está en uso.
- **El envío y el turno son dos cosas.** `turn.submitted` dice si el mensaje entró. `turn.state`, cómo va.
- **Todo final de un turno dice cuántos mensajes ajenos tuvo.** Un veredicto con mensajes de otros no es independiente.
- **El encargo viaja como plantilla, campos, texto y hash del texto.** Así se comprueba qué se le dijo a cada rol sin guardar el texto.
- **Una prueba dice su clase:** `machine`, con quién y cómo la comprobó, o `attested`, con qué agente la afirmó. Afirmar no es comprobar.
- **La ocupación es de cada máquina:** no poder ver una no esconde a las demás.
- **`transport` es texto para mostrar.** El contrato no nombra ningún producto, y un test lo comprueba.

Qué se hace con cada cosa (reintentar, bloquear, exigir un gate) es del núcleo y no está acá. Tampoco cómo comprueba el host quién es un cliente, ni qué le contesta.

## Probarlo

```sh
(cd factory && blood test)                    # Blood 0.0.26
node --test "adapters/test/*.test.ts"         # Node 22.18 o más nuevo
node factory/ci/blood.mjs formal              # el modelo de las entregas
```

Cada línea de `casos/` es un caso: qué se comprueba (`check`), lo que ya se sabe (`given`), el mensaje y qué tiene que dar (`gives`). Un caso nuevo corre en los dos lenguajes sin tocar código.

[`delivery_tests.blood`](../factory/delivery_tests.blood) explora un comando contra un host que se corta y es reemplazado, un adaptador que se corta y una red que pierde, repite y desordena. Usa las mismas reglas: si una se rompe, la exploración muestra los pasos.
