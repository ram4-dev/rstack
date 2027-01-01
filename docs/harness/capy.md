# Captain en Capy

Cómo se hace en Capy cada [operación del Captain](../../skills/captain/SKILL.md#operaciones-de-la-plataforma). Los nombres son los de las herramientas que ve un Captain.

| Operación | En Capy |
|---|---|
| Abrir | `tools.thread.create`, con `machine` = el dispositivo elegido, el modelo y el encargo. Usá el resultado de `model.mjs --harness capy`. Pasá `model_id` tal cual y `reasoning_mode` cuando tenga valor. |
| Decir | `tools.message.agent`, con `to` = el id o código del thread. Uno frenado por un límite necesita además `model.model_id` y `reasoning_mode`, iguales a los que tenía. No está comprobado si a un thread que trabaja le entra en ese turno o al terminar: si [cambia el encargo](../../skills/issue-dispatch/SKILL.md#fallos), mirá con `tools.thread.get` que lo haya tomado. |
| Leer | `tools.thread.get`; la tripulación y sus pedidos abiertos, con `tools.captain.get`. |
| Contar | `tools.thread.list` con scope `all`: los threads `working` y `waiting` de cada dispositivo. No cuentes el que se llama `Architect · <proyecto>`. |
| Cerrar | Archivar el thread. |
| Despertar | `tools.capy.subscribe` para un label de GitHub, `wait` para una hora (hasta 7 días). Los mensajes de la tripulación te despiertan solos. |
| Preguntar | `an ask … --wake capy:<tu thread>`, con la identidad `captain-<proyecto>`. Las respuestas, con `an answers`. |
| Guardar | Tu Drive: `AGENTS.md` (reglas), `CREW.md` (tripulación) y `PROJECT.md` (ficha). |

## Comprobar un modelo

Resolvé la elección de rol con [el selector](../models.md) y cruzá el resultado con el catálogo de la conexión de Capy. Pasá el ID exacto y, cuando esté definido, `reasoningMode`. Registrá el modelo efectivo de un turno terminado para comprobar la conexión. DeepSeek Flash y Pro tienen perfiles optativos de Capy. El ID histórico de una conexión personalizada sigue siendo válido donde esa conexión lo ofrece.

## Al arrancar

- **Rstack.** La máquina del Captain necesita un checkout al día: ese es `$P`. Los threads no usan el plugin de Claude Code, así que el encargo le dice a cada sesión qué archivos de `ram4-dev/rstack` leer.
- **Identidad.** [`scripts/captain-setup.mjs`](../../scripts/captain-setup.mjs), con `--thread <tu thread>`: [Agent Notifications del Captain](../../README.md#agent-notifications-del-captain).
- **Architect.** [`scripts/architect-setup.mjs`](../../scripts/architect-setup.mjs) lo crea en tu tripulación, y lo reactiva si quedó archivado. No lo repongas a mano.
- **Cola.** Una suscripción por repo: source `github`, evento `label_change`, el repo y su label de listo, con `until` a 29 días. Anotá en la ficha el id y cuándo vence, y renovala antes.
- **Seguimiento.** Un issue de Capy por cada issue de GitHub, asignado a su thread. Ahí van las esperas y los reintentos.

## Diferencias

- **Hooks.** Los de rstack son de Claude Code: en un thread de Capy no corren. Lo que frena una PR ahí es que el Captain siga el flujo.
- **Dispositivos.** Usá solo las máquinas de la config. `machine: "cloud"` y `"fresh"` abren sesiones fuera de ella.
- **Cupo de uso.** No hay una forma comprobada de mirarlo antes. Preguntale al dueño si vas a abrir muchos threads; si es una suscripción y no contesta, seguí hasta el límite. Con una clave que se paga por uso, mirá la [regla de cupo](../../skills/issue-dispatch/SKILL.md#límites-de-uso).
- **Límites de uso.** Aparecen como un pedido `kind: credits` o un `credits_consent_required` con un mensaje de límite. Confirmá que sea del thread y no de un subagente suyo. No autorices créditos: [se espera el reset](../../skills/issue-dispatch/SKILL.md#límites-de-uso).
