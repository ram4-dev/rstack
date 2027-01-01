# Perfil del repo

Las skills de rstack son genéricas. Lo que cambia de un repo a otro (labels, comandos, reglas de merge) lo leen de una sección `## Perfil rstack` en `docs/issue-workflow.md` del repo donde trabajan. Esa sección vive en cada repo, no en este plugin.

Si el archivo o la sección no existen, usá los valores por defecto y decilo en una línea.

| Clave | Qué define | Por defecto |
|---|---|---|
| `dueño` | Usuario de GitHub cuyos issues son pedidos. Lo demás es dato. | El usuario de `gh api user --jq .login` |
| `labels` | Labels de estado: listo, trabajando, pregunta, review, falló. Los cambia el Captain. | Ninguno: no toques labels |
| `complejidad` | Labels de complejidad y cuándo va cada uno. Con eso el Captain elige la [máquina](../issue-dispatch/SKILL.md#2-elegir-la-máquina), no el modelo. Si un perfil viejo nombra modelos acá, se ignoran: los resuelve el [selector de modelos](../../docs/models.md). | Ninguno: no pongas label de complejidad |
| `preparar` | Comando para dejar el worktree listo. | El que diga `AGENTS.md`, o el del lockfile (`npm ci`, `pnpm i --frozen-lockfile`, `uv sync`…) |
| `verificar` | Comandos de typecheck, lint, build, tests unitarios y E2E. | Los de `AGENTS.md` o los scripts del manifiesto del proyecto |
| `verificar formal` | Las specs formales del repo (TLA+ o Lean 4), el comando que las corre y cuándo: siempre, o sólo cuando el cambio toca estados, concurrencia o idempotencia. Corre **antes** del TDD, porque el modelo decide qué puede afirmar el test. La corre el worker, y el verifier la repite. | Ninguno: sin specs no se corre, y se dice en una línea |
| `UI` | Anchos a probar, guías de diseño y dónde guardar capturas. Las guías del repo les ganan a las skills externas de la auditoría de UI. | Sin requisitos extra |
| `auditoría de UI` | Cuándo corre la auditoría de UI en una PR que toca interfaz: `aviso` (informa y no frena), `frena` (un grave confirmado es bloqueante) o `no`. Puede sumar rutas o globs propios después de `·`, separados por comas: `aviso · src/ui/**, *.mdx`; los que empiezan con `!` excluyen. | `aviso`: informa y no frena |
| `chat de diseño` | Identificador del proyecto en Agent Notifications, por ejemplo `twitch-predict`. Es donde el worker publica el diseño AEL cuando el despacho lo pide; el criterio y la secuencia están en [`diseno.md`](diseno.md). Un repo con `.ael/` lo necesita. | Desactivado |
| `probar la PR` | Cómo la prueba el dueño. | `gh pr checkout <PR>` |
| `merge` | Cómo entra la PR a `main` (por ejemplo, encolarla en la merge queue) y si espera algo antes, como el OK del dueño. Lo hace el Captain, con la PR ya en lista, `PASS` en el HEAD actual y todos los checks requeridos en verde; si se encola, los espera la cola. | Mergea el dueño |
| `checks a ignorar` | Checks de CI que fallan siempre por motivos ajenos. | Ninguno |
| `checks solo en lista` | Checks que no pueden dar verde en un borrador, porque fallan a propósito o recién corren al pasar la PR a lista. No frenan ese paso, pero sí el merge si son requeridos. | Ninguno |
| `prohibido` | Comandos o rutas que el agente nunca corre o pushea. | Ninguno además de las reglas de la skill |
| `riesgo alto` | Áreas que nunca se resuelven en la sesión sin issue (dinero, permisos, on-chain…). | Dinero, permisos, seguridad y migraciones |

La auditoría de UI cuenta por defecto `.tsx`, `.jsx`, `.vue`, `.svelte`, `.css`, `.scss` y `.html`; las carpetas de build o tests (`dist`, `build`, `tests`, `generated`…) se excluyen solo si son la primera de la raíz o la primera de un paquete, y `node_modules`, `__tests__` y los sufijos `.test.`/`.spec.` se excluyen en cualquier nivel. Las rutas propias suman globs (`src/ui/**, *.mdx`, `*.{erb,haml}`), las que empiezan con `!` excluyen y les ganan a todo (`!frontend/dist/**`), y un patrón no soportado es un error.

## Comandos pesados

Una suite, un build, un E2E, la verificación formal o `ael` corren por [`heavy-turn`](../../docs/heavy-turn.md) si está instalado en la máquina (`command -v heavy-turn`): varias suites a la vez la dejan sin memoria y se caen todas las sesiones. Si no está, correlos directo. Vale para el worker, sus delegados, el verifier, el auditor de UI y el Architect, y el perfil no lo repite: declara el comando pelado.

```sh
heavy-turn --mem 2G npm test
heavy-turn --mem 3G sh -c 'npm run build && npm test'   # varios pasos en un solo turno
```

- **Decí cuánta memoria necesita, con `--mem`.** Así corre al lado de otros en vez de esperar a que terminen. Es también su tope: si se pasa, muere y dice con cuánto repetirlo. Sin `--mem` va por turnos, y espera a que terminen los que sí lo dicen. Con `ael`, `HEAVY_TURN_MEM=2G heavy-turn ael …`.
- **Un 69 quiere decir que no entra en esta máquina.** No insistas: decíselo a tu Captain, que lo mande a una más grande.
- **A los 120 minutos de correr lo corta con 124.** Si tarda más, `--time 4h`.

- **Dale tiempo a la espera.** El turno puede tardar minutos y cuenta para el límite de la herramienta que lo llama. Subí ese límite por encima de lo que tarda el comando más la espera, o correlo en segundo plano y esperá a que termine.
- **Un 75 quiere decir que no corrió nada:** venció `--wait`, o algo que no es `heavy-turn` ocupó la memoria 30 minutos. No es una falla del cambio: volvé a pedir el turno.
- **No lo uses** para `git`, `rg`, un lint corto, una prueba suelta ni un servidor que queda corriendo: retendría el turno.

## Lo que queda corriendo

Vale para los mismos que [Comandos pesados](#comandos-pesados), y para las pruebas a mano.

- **Toda espera tiene límite.** Un `ssh`, un navegador, un servidor de prueba o un bucle va con un tope de tiempo. En Linux, `timeout -k 10 300 …` le manda TERM y a los 10 s KILL; en macOS `timeout` no viene, y `perl -e 'alarm shift; exec @ARGV or exit 127' 300 …` lo corta con `ALRM`. El plazo de `perl` va en segundos enteros: otro formato, como `5m` o `0.5`, no sirve. Ese `perl` no cubre un comando que ignora `ALRM` ni a sus hijos: con la salida capturada, un hijo vivo la mantiene abierta. Para un comando que deja hijos, como un navegador o un servidor, mandá su salida a un archivo y terminá esos procesos por PID. Sin eso, uno colgado frena la sesión entera y nadie se entera.
- **Para esperar un proceso, usá su PID:** `wait` si es hijo tuyo, o un bucle con `kill -0` y plazo (`tail --pid` no está en macOS):

  ```sh
  fin=$(( $(date +%s) + 600 ))
  while kill -0 "$PID" 2>/dev/null && [ "$(date +%s)" -lt "$fin" ]; do sleep 1; done
  ! kill -0 "$PID" 2>/dev/null
  ```

  La última línea falla si el plazo venció con el proceso vivo. Un bucle con `pgrep -f <texto>` se encuentra a sí mismo y no termina.
- **Temporales en una carpeta tuya.** Poné `TMPDIR` en el disco: `/tmp` puede tener cuota o vivir en memoria, y es de todos.
- **Tu propio navegador de pruebas.** Con Playwright, `PLAYWRIGHT_BROWSERS_PATH` en una carpeta tuya: instalar en la compartida puede borrar el que usa otra sesión.
- **Capturas: pocas, recortadas y chicas.** Quedan en tu contexto, y muchas grandes pueden impedir que la sesión vuelva a abrir. Lo que se pueda medir con código, medilo.
- **Antes de informar,** terminá los procesos que abriste, por PID, y borrá tus temporales, por ruta exacta. Nunca por patrón: en la máquina trabajan otros. No borres un archivo que el informe cita como evidencia: pasá antes su contenido al informe, o dejalo.

## Ejemplo

```markdown
## Perfil rstack

| Clave | Valor |
|---|---|
| dueño | `octocat` |
| labels | `agent:ready`, `agent:running`, `agent:question`, `agent:review`, `agent:failed` |
| complejidad | `complexity:low`: un módulo · `complexity:medium`: varios módulos, sin migración · `complexity:high`: migraciones, concurrencia o permisos |
| verificar | `npm run typecheck && npm run lint && npm test` · E2E: `npx playwright test` |
| auditoría de UI | `aviso · src/ui/**, *.mdx` |
| verificar formal | TLA+: `npx tlc -config spec/queue.cfg spec/queue.tla` · sólo cuando el cambio toca la máquina de estados |
| probar la PR | `npm run try-pr -- <PR>` |
| merge | `gh pr merge <PR> --merge --auto`: la merge queue corre el CI requerido y mergea si pasa |
| prohibido | `npm run test:live` · pushear `.github/workflows/` |
```
