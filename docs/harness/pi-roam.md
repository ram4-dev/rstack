# Captain en Pi Roam

Cómo se hace en Pi Roam, con el plugin Captains, cada [operación del Captain](../../skills/captain/SKILL.md#operaciones-de-la-plataforma). Describe lo que hay hoy.

| Operación | En Pi Roam |
|---|---|
| Abrir | `start`, con nombre, encargo y modelo. No elige máquina: ver abajo. |
| Decir | `tell`. |
| Leer | `list_crew` y `read_crew`. El informe final de cada sesión te llega solo, como mensaje. |
| Contar | Solo tu tripulación, con `list_crew`. No ves las sesiones de otros Captains. |
| Cerrar | `stop_crew` para frenar, `release` para soltar una que terminó. |
| Despertar | Un mensaje de una persona o el informe de una sesión. Nada por hora ni por GitHub. |
| Preguntar | `pi__things__workspace__ask`, con `question`, `why` y `choices`. La respuesta llega a tu conversación. |
| Guardar | `write`: tus reglas, las de la tripulación y tus notas. La ficha del proyecto va en las notas. |

`issue` lleva el registro de cada trabajo: usalo para las esperas y los reintentos.

## Abrir en otra máquina

La sesión arranca en la máquina del Captain. El encargo tiene que empezar así:

> Primero, mudate: `pi__sessions__session__configure` con `location: {machine: "<id o nombre>", folder: "<carpeta>"}`. Comprobalo con `hostname`. Si falla, pará e informá el error: no trabajes en otra máquina.

El nombre de la máquina en Pi tiene que coincidir con el de la config. Si no, anotá la equivalencia en tus notas.

El modelo de `config/models.json` va con el proveedor que lo ofrezca en este Pi. Si no lo tiene ninguno, el issue espera y se lo decís al dueño.

## Lo que falta, y qué hacer

- **Contar entre Captains.** El tope de una máquina compartida no se puede comprobar desde acá. Pasale a `machine-load.mjs` lo que ves, decile al dueño que ese número es parcial y, si hay varios Captains, pedile que reparta las máquinas o los topes entre ellos.
- **Despertar por GitHub.** Barré la cola cada vez que algo te active. Al arrancar, avisale al dueño que un label nuevo no te despierta: tiene que escribirte.
- **Despertar por hora.** Tampoco hay. Anotá la hora del reset, decile al dueño que lo que espera se retoma cuando algo te despierte después de esa hora, y seguí con lo demás.
- **CI.** No te avisa. Antes y después de pasar la PR a lista, esperá los checks en el mismo turno con `gh pr checks <PR> --watch`. Al pasar a lista, comprobá primero que ya hayan aparecido todos los requeridos.

## Diferencias

- **Tripulación.** Una sesión no te escribe por su cuenta: todo llega en su informe final. Un worker con una pregunta termina lo que no depende de ella, la pone en el informe y sigue cuando le contestás con `tell`. En el diseño AEL, publicar una versión también termina el turno.
- **Rstack.** `$P` es un checkout de `ram4-dev/rstack` en tu máquina. Cada sesión necesita el suyo en la máquina donde trabaja: decile en el encargo qué archivos leer.
- **Hooks.** Los de rstack son de Claude Code: en una sesión de Pi no corren.
- **Architect.** `architect-setup.mjs` habla con la API de Capy y acá no sirve. Abrilo con `start`, con el nombre `Architect · <proyecto>` y el encargo de seguir [`agents/architect.md`](../../agents/architect.md). Su clave y su lugar en el chat de diseño los crea el dueño desde la app de Agent Notifications.
