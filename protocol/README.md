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

El adaptador empieza con `hello`: qué puertos tiene, en qué versión, con qué **capacidades** y con qué **hechos**. Una capacidad es algo opcional que sabe hacer. Un hecho cambia qué puede contestar tras un corte: si lleva registro (`remembers`) y qué comandos, repetidos, entran una sola vez (`idempotent`).

La respuesta es `welcome`, o `refused` con la lista de lo que falta: `["execution/1:archive", "human/1"]`. Cuentan solo los puertos que declaró **y** que la configuración le permite.

Lo que rompe sube el primer número de la versión, solo en ese puerto. Lo que se agrega sube el segundo, y se actualiza primero el host: un adaptador más nuevo que él no entra.

## El sobre

Todo comando lleva:

- **`command_id`**. Se repite con el mismo hasta que un evento lo cierra, y ese evento lo nombra.
- **`again`**: ya se mandó antes, o pudo haberse mandado. Al repetir cambian solo esto y la época.
- **`host_epoch`**, un número que crece con cada host. Con uno menor al último que vio, el adaptador no empieza nada: así un host viejo no puede seguir mandando.
- **`expires_at_ms`**. Desde ese momento ya no se empieza.

La respuesta es una de tres: `done`; `none`, consta que no pasó nada, y por qué; o `unknown`, no se sabe. Vencer o llegar de un host viejo **solo impide empezar**: no prueba que no haya empezado antes.

```json
{"type":"command","v":1,"command_id":"c7","again":false,"host_epoch":3,"expires_at_ms":1790000000000,"command":{"type":"issue.read","repo":"acme/demo","number":12}}
{"type":"event","v":1,"event_id":"e9","host_epoch":3,"at_ms":1789999990000,"event":{"type":"issue.seen","command_id":"c7","result":{"effect":"unknown","detail":"se cortó la red"}}}
```

- **Un campo desconocido se rechaza**, igual que uno que falta. Lo que un tercero quiera agregar va en `ext`, que no se mira. Se garantiza su valor, no su escritura: puede cambiar el orden de las claves, y `1.0` puede volver como `1`. Un número que no entra exacto en JavaScript va como texto.
- **`null` es «no se sabe» o «no hay»**, nunca cero ni vacío. `occupancy: null` es que no se sabe qué hay en esa máquina; `[]`, que consta que no hay nada. En una medición, cada dato que la máquina no diga es `null`; qué hace el placement con eso se decide en [#96](https://github.com/ram4-dev/rstack/issues/96).
- **Los números son enteros desde 0.** `_milli` son milésimas: `ram_gb_milli: 1500` es 1,5 GB. `_micro` son millonésimas.

## Qué contesta un adaptador

Según cuándo le llega un comando. «Con memoria» es `remembers: true`: anota antes de empezar y al terminar. Sin memoria, todo comando repetido es igual para él.

| | Con memoria | Sin memoria, idempotente | Sin memoria |
|---|---|---|---|
| **Antes de empezar** | Lo hace | Lo hace | Lo hace |
| **Empezado y sin respuesta** | Busca cómo salió: `done` o `unknown`. Si es idempotente, lo hace otra vez | Lo hace otra vez | `unknown` |
| **Terminado y sin respuesta** | El mismo resultado | Lo hace otra vez | `unknown` |
| **Repetido, y la primera vez no llegó** | Lo hace | Lo hace | `unknown` |
| **Repetido y vencido** | No empezó: `none`. Empezó: lo busca. Terminó: el mismo resultado | `unknown` | `unknown` |
| **Repetido por un host nuevo** | Como repetido, según lo que anotó | Lo hace otra vez | `unknown` |
| **Repetido por un host viejo** | Como vencido | `unknown` | `unknown` |

- **Vale para los once que cambian algo:** `session.create`, `turn.submit`, `turn.cancel`, `session.archive`, `issue.comment`, `issue.label`, `change.ready`, `check.publish`, `human.ask`, `human.notify` y `human.withdraw`. Cada adaptador declara cuáles son idempotentes en él.
- **Los cinco que solo miran** (`turn.inspect`, `machines.observe`, `issue.read`, `change.read`, `branch.read`) se hacen siempre de nuevo. Vencidos o de un host viejo, `none`: mirar no cambia nada, así que es verdad.
- Si todavía está en eso, contesta al terminar.

Cada celda, para cada comando, tiene su caso en [`entregas.ndjson`](casos/entregas.ndjson).

**Cómo está un turno** tiene una sola respuesta para cada situación:

| Qué pasa | Respuesta |
|---|---|
| Consta que el envío nunca entró | `done` con `absent` |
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
```

Cada línea de `casos/` es un caso: qué se comprueba (`check`), lo que ya se sabe (`given`), el mensaje y qué tiene que dar (`gives`). Un caso nuevo corre en los dos lenguajes sin tocar código.
