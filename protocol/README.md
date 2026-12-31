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

- **`remembers`**: anota cada comando, de cada factory, antes de empezarlo y su resultado al terminar, y no lo pierde.
- **`shared_epoch`**: guarda la mayor época que vio de cada factory donde la ven todos los hosts que lo usan. Sin eso nada frena a un host viejo.
- **`create`** y **`submit_idempotent`**, en `execution`: qué pasa si se repite un crear o un enviar.

En serio, todo puerto que cambia algo tiene que tener `shared_epoch`, y en `execution` se tiene que poder repetir todo (`execution/1:repeats`): crear no puede ser `starts_work`, y enviar tiene que ser idempotente. También tiene que saber archivar, que es lo que cierra una cancelación en duda, y correr sus agentes con otro usuario que el host (`separate_user`): con el mismo, podrían escribir su carpeta de estado. Un adaptador que no llega sirve para pruebas.

La respuesta es `welcome`, o `refused` con la lista de lo que falta: `["execution/1:archive", "human/1"]`. Quien ofrece `execution` ofrece también `machines`, aunque sea con una sola máquina fija: así la máquina de una sesión es siempre de quien la abre. Cuentan solo los puertos que declaró **y** que la configuración le permite. `welcome` le dice qué nombre le da la configuración, y ese es el que va en sus `Ref`. El que trae `hello` es solo para mostrar.

Lo que rompe sube el primer número de la versión, solo en ese puerto. Lo que se agrega sube el segundo, y se actualiza primero el host: un adaptador más nuevo que él no entra.

## El sobre

Todo comando lleva:

- **`factory`**, un id que se crea una sola vez, con la carpeta de estado. Las épocas, los `command_id`, las marcas de los comentarios y los `question_id` son de cada factory: dos que usan el mismo adaptador no se frenan ni se mezclan. Los eventos también lo llevan.
- **`command_id`**. Se repite con el mismo hasta que un evento lo cierra, y ese evento lo nombra. Con el mismo id no puede cambiar el contenido.
- **`host_epoch`**, un número que crece con cada host. Con uno menor al último que vio, el adaptador no empieza nada: así un host viejo no puede seguir mandando.
- **`expires_at_ms`**: hasta cuándo sirve **esta entrega**. Al repetir se pone uno nuevo. Evita que algo viejo empiece tarde; que las cuentas cierren no depende de ningún reloj.

La respuesta es una de tres:

- **`done`**: pasó.
- **`none`**: no pasó, y ese comando ya no va a pasar. De algo que cambia, solo lo puede decir un adaptador con memoria.
- **`unknown`**: no se sabe. No cierra nada.

**De un `unknown` se sale repitiendo el mismo comando hasta tener `done` o `none`.** No hace falta averiguar si pasó: repetirlo da lo mismo. Eso supone que alguna entrega llega a tiempo y que el servicio la acepta; mientras no pase, sigue sin saberse, y nadie miente.

**Primero se anota, después se manda.** Si se corta en el medio, el que sigue lo encuentra anotado y lo repite. Al revés, no sabe que salió: lo manda con otro id, y se hace dos veces.

```json
{"type":"command","v":1,"factory":"f-3b1c","command_id":"c7","host_epoch":3,"expires_at_ms":1790000000000,"command":{"type":"issue.read","repo":"acme/demo","number":12}}
{"type":"event","v":1,"factory":"f-3b1c","event_id":"e9","host_epoch":3,"at_ms":1789999990000,"event":{"type":"issue.seen","command_id":"c7","result":{"effect":"unknown","detail":"se cortó la red"}}}
```

- **Un campo desconocido se rechaza**, igual que uno que falta. Lo que un tercero quiera agregar va en `ext`, que no se mira. Se garantiza su valor, no su escritura: puede cambiar el orden de las claves, y `1.0` puede volver como `1`. Un número que perdería cifras se rechaza: va como texto. Si un mensaje tiene dos errores, cada lenguaje puede señalar uno distinto.
- **`null` es «no se sabe» o «no hay»**, nunca cero ni vacío. `occupancy: null` es que no se sabe qué hay en esa máquina; `[]`, que consta que no hay nada. En una medición, cada dato que la máquina no diga es `null`; qué hace el placement con eso se decide en [#96](https://github.com/ram4-dev/rstack/issues/96).
- **Los números son enteros desde 0.** `_milli` son milésimas: `ram_gb_milli: 1500` es 1,5 GB. `_micro` son millonésimas.

## Qué contesta un adaptador

Los mensajes se pierden, se repiten y llegan en cualquier orden. Esto hace un adaptador con un comando que cambia algo:

| La entrega | Con memoria | Sin memoria |
|---|---|---|
| **A tiempo** | No empezó: lo hace. Empezó: lo hace otra vez. Terminó: el mismo resultado | Lo hace, aunque sea otra vez |
| **Vencida, o de un host viejo** | Terminó: el mismo resultado. Si no, `unknown` | `unknown` |
| **De algo que no sabe hacer, o no es suyo** | No empezó: `none`. Empezó: `unknown`. Terminó: el mismo resultado | `unknown` |

- **«Otra vez» no hace nada de más.** Crear y enviar, por lo que declara el adaptador. Cancelar, archivar, poner un label, pasar a lista, publicar un check, retirar y preguntar con el mismo `question_id`, porque dejan todo igual. Un aviso puede llegar dos veces. Antes de comentar se busca la marca, y si está es `done`; aun así, un comentario puede quedar repetido.
- **Si crear o enviar no se pueden repetir,** el que tiene memoria y ya empezó busca cómo salió, y si no aparece contesta `unknown`. Eso queda para una persona, y por eso no se acepta en serio.
- **Un envío cuyo turno se canceló no se hace otra vez:** con memoria, si no empezó es `none`, y si empezó se busca.
- **Un `none` se anota,** y ese comando no empieza nunca más. Si no era el primer intento, no poder ahora es `unknown`, no `none`.
- **El mismo id con otro contenido lo rechaza el adaptador.** No puede confiar en que lo note el servicio: alguno ignora el cambio y contesta como si nada.
- **De a uno por comando.** Mira y anota en un solo paso. Si todavía está en eso, contesta al terminar.
- **De a uno por turno.** Enviar, mirar y cancelar el mismo turno de una sesión no se cruzan. Si no, una mirada podría leer que el envío no está, el envío empezar, y la mirada anotar que ya no entra.
- **Los que miran** (`machines.observe`, `issue.read`, `change.read`, `branch.read`) se hacen de nuevo cada vez. `turn.inspect` también, pero con memoria puede dejar algo anotado: que ese envío ya no entra.

Cada celda, para cada comando, tiene su caso en [`entregas.ndjson`](casos/entregas.ndjson). Si llegan un `done` y un `none` del mismo comando, alguien mintió: vale el `done`, en cualquier orden, y se avisa.

**Un cambio posterior puede deshacerse.** Un label, un «pasar a lista» o un check que quedó demorado puede entrar después de otro más nuevo sobre lo mismo. El contrato no lo evita: por eso se vuelve a leer antes de decidir.

## Lo que nadie preguntó

Algunos eventos no contestan un comando. Se sellan con la época vigente al **entregarlos**, no con la de cuando pasó la cosa: si cambió el host, el mismo `event_id` se entrega de nuevo. Todo dato que no se puede volver a mirar se puede volver a pedir:

| Si se pierde | Cómo se recupera |
|---|---|
| `turn.changed` | Se mira el turno con `turn.inspect` |
| `human.answered` | El adaptador la guarda y la repite hasta que el host acusa recibo (`received`) o la pregunta se cierra. Y repetir `human.ask` la trae: la pregunta sigue abierta hasta que la contesten o se retire |
| `limits.seen` | No hace falta: vale el último, y el adaptador lo cuenta otra vez después de cada `welcome` |
| `clock.tick` | No hace falta: viene otro |
| `trigger.fired` | Con `keep`, el adaptador lo guarda y lo repite hasta el acuse. Sin `keep` se puede perder, y un workflow que no lo tolera lo exige en el saludo |

El host acusa recibo después de anotar, también si la respuesta no vale: repetirla no cambiaría nada, y la pregunta sigue abierta. Un acuse de un host viejo no cuenta.

## Cómo está un turno, y qué libera la máquina

**Cómo está un turno** tiene una sola respuesta para cada situación:

| Qué pasa | Respuesta |
|---|---|
| El envío no está | `done` con `absent`. Con memoria **cierra ese turno para siempre**, también si solo se lo miró: lo anota, y ese envío ya no entra. Sin ella es solo lo que se ve ahora |
| Entró, o pudo haber entrado, y la sesión ya no se puede leer | `done` con `unreachable` |
| No se pudo preguntar; más tarde quizá sí. O empezó a enviarlo y todavía no se ve | `unknown` |

**Qué libera la máquina.** Cancelar la orden no la libera, y el envío en duda no se repite. La libera una de estas cosas, y siempre del **turno en curso** de esa sesión:

- un final: `answered`, `failed` o `cancelled`. El de un turno anterior no cuenta;
- `absent`, de un adaptador con memoria;
- `session.archived` con `done`: en esa sesión no corre ni puede entrar ningún turno.

Que no corra un turno no dice que no quede un **proceso** suelto. Eso solo lo promete un adaptador que declara `cage`. Sin eso, cuánto esperar es política, y no está acá.

**Cancelar con un crear en duda.** Todavía no hay sesión aceptada:

- si crear es `inert`, la reserva se suelta en el momento y no se lo espera más. Si la sesión aparece, da `lost` y se limpia: sin un envío no hace nada;
- si es `idempotent`, puede estar trabajando. Se repite hasta conocer la sesión, y se archiva. Recién ahí se libera la máquina.

## Quién puede qué

Nadie dice quién es: lo pone el host. La época vigente, los puertos permitidos y qué sesión es de qué intento también los sabe él, y no los toma de un mensaje.

Un adaptador solo puede mandar eventos de los puertos que declaró y tiene permitidos, sobre sesiones y máquinas suyas, y contestar comandos que se le mandaron a él. No puede anunciar un turno de otro intento. Tampoco dar un dato que no declaró que sabe dar: eso va en `null`.

Si un agente contesta una pregunta, el adaptador dice en qué sesión corre, y el host decide si es un intento suyo. De un agente que no corre en ese adaptador no lo puede saber, y no vale.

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

- **Una sesión de más no se confunde.** Si repetir un crear dejó otra, da `lost`: es para limpiar. La que ya se aceptó da `late`: está en uso.
- **El envío y el turno son dos cosas.** `turn.submitted` dice si el mensaje entró. `turn.state`, cómo va.
- **Todo final de un turno dice cuántas entradas ajenas hubo.** Cuenta todo lo que el agente pudo leer y no mandó la factory: antes del primer envío, entre turnos y durante. Un veredicto con entradas ajenas no es independiente. El que no declaró que puede contarlas dice `null`.
- **Una falla dice de quién es, y en qué se apoya.** Ante la duda es `unknown`, nunca `infrastructure`.
- **Una respuesta no repite de qué issue o cambio es.** Lo dice el comando que contesta: así no se pueden contradecir.
- **El encargo viaja como plantilla, campos y texto, con un hash de los tres.** Así se comprueba qué se le dijo a cada rol sin guardar el texto.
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

[`delivery_tests.blood`](../factory/delivery_tests.blood) explora un comando y su cancelación en dos turnos, con dos hosts, un adaptador que se corta mientras su pedido sigue vivo, y una red que pierde, repite y desordena. Decide con las mismas reglas de envío, reacción y cierre: si una de esas se rompe, muestra los pasos. Las contradicciones, las respuestas tardías, las épocas de los eventos y los acuses los cubren los casos, no el modelo.
