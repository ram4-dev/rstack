# heavy-turn

[`scripts/heavy-turn`](../scripts/heavy-turn) corre un comando pesado (una suite, un build, `ael`) cuando entra en la memoria de la máquina, y con un tope: si se pasa, muere él y no lo demás. Así varios agentes trabajan a la vez sin dejarla sin memoria. Es un script de bash que no depende de ninguna plataforma: sirve igual para un agente o para una persona.

Cuándo lo usa un agente, y cuánto tiempo tiene que darle, está en [Comandos pesados](../skills/issue-worker/perfil.md#comandos-pesados).

```sh
heavy-turn --mem 2G npm test                      # lo que necesita: entra al lado de otros
heavy-turn --mem 5G --time 4h cargo build --release
heavy-turn --memory 4G npm test                   # solo un tope: también va por turnos
heavy-turn npm test                               # sin decirlo: por turnos, con el tope que la máquina aguante
heavy-turn --mem 3G sh -c 'npm run build && npm test'   # varios pasos en un solo turno
heavy-turn --status                               # quién corre, desde cuándo, cuánto usa y quién espera
```

## Instalarlo

Una máquina con el [sync de rstack](../vps/README.md#heavy-turn) lo recibe y lo actualiza sola. En las demás donde corran workers, verifiers o auditores de UI, a mano, con el usuario de los agentes y desde un checkout de rstack al día:

```sh
mkdir -p ~/.local/bin
install -m 755 scripts/heavy-turn ~/.local/bin/heavy-turn
command -v heavy-turn && heavy-turn --status
```

Si `command -v` no lo encuentra, falta `~/.local/bin` en el `PATH` de las sesiones de los agentes. Para actualizarlo, repetí el `install`: no corta lo que está corriendo, y la versión anterior y esta se esperan entre sí.

## Cuándo corre

Siempre se deja libre un mínimo: 1 GB en máquinas de hasta 8 GB de RAM y 1,5 desde ahí. Con `--mem`, un comando corre cuando lo que necesita entra por encima de eso, contando lo que ya reservaron los demás aunque no lo hayan gastado.

| | `--mem 3G` | `--memory 3G` | Sin decir nada |
|---|---|---|---|
| Quién corre a la vez | otros con `--mem` que entren, hasta la mitad de los núcleos (mínimo 2) | uno cada 4 núcleos y 8 GB, mínimo 1 | igual |
| Memoria para arrancar | 3 GB sobre el mínimo | la que espera uno sin decir nada, o la que pide si es menos. A los 30 minutos corre igual y avisa | un cuarto de la RAM, hasta 4 GB, sobre el mínimo |
| Tope | 3 GB | 3 GB, fijo, sin pasar de la RAM menos el mínimo | lo que haya libre sobre el mínimo, sin pasar de la RAM menos 2 GB |

- **Lado a lado corren solo los que dicen `--mem`.** Los que usan `--memory` o no dicen nada van por turnos, y nunca a la vez que uno con `--mem`: cada grupo espera a que termine el otro.
- **Sin decir nada, el tope sube** si después se libera memoria. Nunca baja.
- **Por orden de llegada.** Solo se adelanta alguien a uno al que le falta memoria, y durante 10 minutos: después espera, salvo que el primero no vaya a entrar ni cuando termine lo que corre.
- **Si lo que pide `--mem` no entra nunca en esa máquina,** sale con 69 al instante y dice de qué tamaño la necesita.
- **A otro `heavy-turn` se lo espera sin límite,** salvo que `--wait` ponga uno. Si la memoria la ocupa algo de afuera, a los 30 minutos sale con 75 y lo dice; con `--memory`, corre igual. Con la máquina llena, eso puede llevarla a swap: `--mem` no lo hace.
- **Mientras espera** avisa por stderr al empezar y cada 30 segundos: qué le falta y quién corre.

## Cómo termina

Devuelve el código del comando, salvo:

| Código | Qué pasó |
|---|---|
| 64 | Una opción mal escrita. No corrió nada |
| 69 | No entra nunca en esta máquina. No corrió nada |
| 75 | Venció `--wait`, o pasaron 30 minutos con la memoria ocupada por algo de afuera. No corrió nada |
| 124 | Pasó su tiempo máximo. Lo cortó con `TERM` y, a los 10 segundos, con `KILL` |

El tiempo cuenta desde que corre, no desde que espera, y avisa antes de cortar: con los 120 minutos de fábrica, a los 100. Si lo mata su tope de memoria, dice cuánto llegó a usar y el comando para repetirlo con más, o que hace falta otra máquina.

Después de un corte, el turno se suelta cuando terminaron todos los procesos del comando. A los 10 segundos mata a los que ignoran `TERM`. Lo que un comando deja en segundo plano al terminar por su cuenta sigue corriendo, salvo Chrome, que se cierra.

## Opciones

| Opción | Variable | Por defecto |
|---|---|---|
| `--mem 3G` | `HEAVY_TURN_MEM` | No reserva nada. Si está, manda sobre `--memory` |
| `--memory 3G` o `none` | `HEAVY_TURN_MEMORY` | El tope de la tabla. `none` corre sin tope |
| `--time 90m`, `2h` o `none` | `HEAVY_TURN_TIME` | `120m` |
| `--wait SEGUNDOS` | `HEAVY_TURN_WAIT` | Sin límite, salvo los 30 minutos de memoria ocupada por algo de afuera |
| `--turns N` | `HEAVY_TURN_TURNS` | Cuántos a la vez. Por defecto, los de la tabla |
| | `HEAVY_TURN_DIR` | `/run/lock/heavy-turn`, o `/tmp/heavy-turn` |

Con `ael` usá las variables `HEAVY_TURN_MEM` y `HEAVY_TURN_TIME`: el hook que cuida las firmas no conoce las opciones nuevas, y `heavy-turn` las rechaza ahí. Todos los que usan una máquina tienen que ver la misma carpeta.

## Cómo está hecho

- **El tope lo pone el kernel** (cgroup, con `systemd-run --user` y sin swap). Donde systemd no lo permite sin sudo, y en macOS, un vigilante mira la memoria cada segundo y corta. Es menos exacto: un salto muy rápido puede pasarse, y no ve un proceso que se soltó del comando.
- **Cada pedido es un archivo bloqueado** (`flock`): si el proceso muere, aunque sea con `kill -9`, deja de contar. No hay nada que limpiar a mano. Un `heavy-turn` dentro de otro no espera de nuevo.
- **`--status` muestra el programa y su primera palabra,** no los argumentos, que pueden llevar claves.
- **`--report`** dice lo mismo para otros programas, separado por tabuladores y en MB. El balanceador de Pi Roam lo usa para no abrir sesiones sobre memoria ya prometida.

## Lo que conviene saber

- **Es voluntario:** un build lanzado sin él no tiene tope ni cuenta.
- **Con `kill -9` al script** muere también el comando directo, pero los procesos que ese comando haya abierto pueden seguir. Con `TERM` o Ctrl-C se cortan todos.
- **Chrome puede quedar fuera del tope:** en algunas máquinas, al abrirse se muda a un cgroup propio de systemd. `heavy-turn` anota los de la descendencia del comando y los cierra al terminar, sin tocar otros navegadores, pero no limita ni cuenta su memoria. Uno que se abra y se suelte del comando en menos de dos segundos puede escaparse.
- **Un contenedor con su propio `/run/lock`** tiene sus propios turnos.
- **macOS** no reparte la memoria como Linux: «disponible» es una estimación.

## Pruebas

`node --test scripts/test/heavy-turn.test.mjs`: tarda un par de minutos, usa máquinas de mentira y no toca los turnos reales. Donde systemd de usuario no existe, saltea las del tope del kernel.
