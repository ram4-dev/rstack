# heavy-turn

[`scripts/heavy-turn`](../scripts/heavy-turn) hace esperar su turno a los comandos pesados de una máquina: una suite, un build, `ael`. Así varios agentes trabajan a la vez sin que tres suites juntas la dejen sin memoria. Es un script de bash que no depende de ninguna plataforma: sirve igual para un agente o para una persona.

Cuándo lo usa un agente, y cuánto tiempo tiene que darle, está en [Comandos pesados](../skills/issue-worker/perfil.md#comandos-pesados).

```sh
heavy-turn npm test
heavy-turn -- ael check --strict
heavy-turn sh -c 'npm run build && npm test'   # varios pasos en un solo turno
heavy-turn --status                            # quién tiene cada turno
```

## Instalarlo

Una máquina con el [sync de rstack](../vps/README.md#heavy-turn) lo recibe y lo actualiza sola. En las demás donde corran workers o verifiers, a mano, con el usuario de los agentes y desde un checkout de rstack al día:

```sh
mkdir -p ~/.local/bin
install -m 755 scripts/heavy-turn ~/.local/bin/heavy-turn
command -v heavy-turn && heavy-turn --status   # tiene que mostrar los turnos, libres
```

Si `command -v` no lo encuentra, falta `~/.local/bin` en el `PATH` de las sesiones de los agentes. Para actualizarlo, repetí el `install`: no corta lo que está corriendo.

## Qué hace

1. **Espera un turno.** Si están todos tomados, avisa por stderr al empezar y cada 30 segundos, con quién tiene el primero. El orden de llegada no está garantizado.
2. **Corre el comando** con prioridad baja (`nice 10`) y, si systemd lo permite sin sudo, con un tope de memoria sin swap. Pasado el tope muere ese comando, no otro proceso de la máquina.
3. **Devuelve el código del comando** y libera el turno.

El turno es un candado del kernel (`flock`): si el proceso muere, aunque sea con `kill -9`, queda libre. No hay nada que limpiar a mano. Un `heavy-turn` dentro de otro no espera de nuevo.

## Opciones

| Opción | Variable | Por defecto |
|---|---|---|
| `--turns N` | `HEAVY_TURN_TURNS` | Uno cada 4 núcleos y 8 GB de RAM, mínimo 1 |
| `--memory 3G` o `none` | `HEAVY_TURN_MEMORY` | RAM total menos 2 GB, repartida entre los turnos |
| `--wait SEGUNDOS` | `HEAVY_TURN_WAIT` | Sin límite. Vencido, sale con 75 sin correr nada |
| | `HEAVY_TURN_DIR` | `/run/lock/heavy-turn`, o `/tmp/heavy-turn` |

Una máquina de 4 núcleos y 8 GB queda con un turno y un tope de casi 6 GB. Todos los que usan una máquina tienen que ver la misma cantidad de turnos y la misma carpeta.

## Lo que conviene saber

- **Es voluntario:** solo ordena a quien lo usa.
- **Con `kill -9` al script** muere también el comando directo, pero los procesos que ese comando haya abierto pueden seguir. Con `TERM` o Ctrl-C, si hay tope de memoria, se cortan todos.
- **Un contenedor con su propio `/run/lock`** tiene sus propios turnos.
- **Linux.** Sin `flock`, como en macOS, avisa y corre sin esperar.

## Pruebas

`node --test scripts/test/heavy-turn.test.mjs`: tarda unos 20 segundos y no toca los turnos reales. Donde systemd de usuario no existe, saltea solo las del tope de memoria.
