# Diseño AEL de un issue

Un issue que cambia la arquitectura pasa por diseño antes de implementarse. Lo escribe el worker, lo audita el Architect, lo confirma y lo firma el Captain. Esta página es la única fuente del criterio y de la secuencia: el worker, el Architect y el Captain la leen de acá.

`$P` es la raíz de rstack, como en el paso 1 de [`issue-worker`](SKILL.md).

Aplica solo en repos con `.ael/`. Sin spec no hay nada que diseñar con AEL: el worker sigue su playbook.

## Cuándo pide diseño el Captain

Lo decide al despachar, issue por issue. Es independiente de la complejidad: un issue chico puede cambiar un contrato.

| El issue… | Diseño |
|---|---|
| Agrega un componente | Sí |
| Agrega una relación entre módulos, o una que hoy está prohibida | Sí |
| Cambia un contrato público: API, esquema, evento, formato persistido | Sí |
| Cambia estados, concurrencia, idempotencia o persistencia | Sí |
| Modifica una regla, decisión o frontera existente de `.ael/` | Sí |
| Arregla un bug dentro de una función | No |
| Refactoriza sin cambiar contratos | No |
| Cambia algo visual menor | No |
| Solo toca documentación | No |

Ante la duda, sí: una ronda de diseño cuesta menos que una PR que el verifier frena por un `.ael/` que nadie aprobó. El Captain lo dice en el brief del despacho, con el Architect asignado.

## Roles

| | Captain | Worker | Architect | Verifier |
|---|:---:|:---:|:---:|:---:|
| Decidir si hace falta diseño | ✓ | | | |
| Escribir `.ael/` | | ✓ | | |
| Auditar la propuesta: PASS o CAMBIOS | | | ✓ | |
| Confirmar la versión y firmarla | ✓ | | | |
| Implementar | | ✓ | | |
| Revisar que el código cumple lo firmado | | | | ✓ |

El resto del reparto, incluido quién lanza el verifier, está en [`roles.md`](roles.md).

El Architect no escribe spec ni código, y no firma. Corre donde no hay claves de diseño: una máquina de workers, nunca [la de los Captains](../../README.md#dónde-corre-cada-rol).

## Secuencia

1. **Propuesta.** Antes de tocar código, el worker escribe el cambio en `.ael/` y corre `ael check` sin `--yes`. Sale 3 (`model/readonly-spec`) cuando lo único que falta es la aceptación; cualquier otro error se arregla antes de publicar. No commitea `.ael/` todavía.
2. **Publicación.** En el chat del issue ([Agent Notifications](../agent-notifications/SKILL.md)) publica la versión `vN`: qué cambia y por qué, alternativas descartadas, límites, cómo se van a verificar las garantías, el parche (`git add -N .ael && git diff -- .ael/`) y el hash de `node $P/hooks/ael-accept.mjs tree`. Un mensaje del chat admite hasta 8000 caracteres: si el parche no entra, partilo en mensajes `vN (1/k)`, `vN (2/k)`… con un `requestId` por parte. Avisa al Captain por el canal directo y pausa la implementación.
3. **Auditoría.** El Captain le pasa al Architect el proyecto, repo, issue y versión. El Architect lee el issue, el parche y el estado del spec en la base, lo cruza con los otros diseños en curso del proyecto, y publica `CAMBIOS` con observaciones concretas o `PASS` sobre `vN` y su hash. Le reporta el veredicto al Captain por el canal directo.
4. **Cambios.** Con `CAMBIOS`, el worker publica `vN+1` en el mismo hilo y vuelve al paso 3. Un PASS vale solo para la versión y el hash que nombra.
5. **Firma.** Con el PASS directo del Architect, el Captain aplica el parche sobre la base y comprueba que el hash coincide. Firma con su clave (en la máquina de los Captains; el principal es el de `allowed_signers`) y le manda al worker, en la confirmación directa, el contenido de `accept.json` y `accept.json.sig`:

   ```sh
   git worktree add --detach /tmp/ael-<N> origin/<base> && cd /tmp/ael-<N>
   git apply <propuesta-vN.patch>
   node $P/hooks/ael-accept.mjs tree                     # el hash publicado en vN
   node $P/hooks/ael-accept.mjs sign --key <clave del Captain> --principal captain-<proyecto> --base origin/<base>
   ```

   Que el recibo viaje por un mensaje no lo debilita: la firma se verifica contra `allowed_signers`, y no cierra si el `.ael/` cambia un byte. Con `--base` el recibo queda atado a la transición: dice de qué `.ael/` partía la base, así no sirve para volver a un estado viejo desde otro punto de partida. Si la base se movió y cambió `.ael/` en el medio, el worker rebasa sobre la nueva base y el Captain vuelve a firmar.
6. **Aceptación.** El worker escribe los dos archivos en `.rstack/ael/` y corre `node $P/hooks/ael-accept.mjs verify`. Si pasa, acepta y commitea `.ael/` con el recibo (`ael check --yes`, `git -c ael.architect=true commit`) y recién ahí implementa.

## Durante la implementación

- Si el código pide cambiar algo que no está en lo firmado, vuelve al paso 1 con una versión nueva. Un PASS anterior no cubre un cambio nuevo.
- `ael lock` cambia `.ael/ael.lock` y con eso el hash. Si el worker tiene que lockear al bindear código nuevo, publica el delta que imprime `ael lock` como `vN+1`: el Architect revisa qué firmas y tests quedaron atados, y el Captain vuelve a firmar.
- Si el issue no vino con diseño y aparece la necesidad de cambiar `.ael/`, el worker no la resuelve solo: comenta qué entidad cambia y por qué, y se lo devuelve al Captain, que decide si abre la ronda de diseño.

## El Architect del proyecto

Es uno por proyecto y persistente, como el Captain, pero no es otro Captain: es un thread de su tripulación que no despacha, no planifica y no tiene tripulación propia. Lo crea [`scripts/architect-setup.mjs`](../../scripts/architect-setup.mjs), que también deja la fila `chat de diseño` en el perfil, al poner en marcha el repo (ver [Poner un repo en marcha](../../README.md#poner-un-repo-en-marcha)), y el Captain anota su thread en su PROJECT.md.

«Persistente» quiere decir que siempre hay uno, no que tenga memoria propia. Lo que necesita vive afuera, y un Architect nuevo sigue desde ahí:

| Qué | Dónde |
|---|---|
| Las decisiones del sistema, con razones y alternativas | `.ael/` de cada repo (`ael history`) |
| Cada revisión de un issue: versiones, observaciones, veredicto | El hilo del issue en el chat de diseño |
| PASS vigentes, diseños en curso y su orden, criterios fijados | El registro: hilo `rstack/architect#1` del chat del proyecto |
| Quién es | La clave `architect-<proyecto>` en Agent Notifications, en la VPS donde corre |
| Dónde corre | Un thread de la tripulación del Captain, en una VPS de workers, sin claves de firma |

No ocupa lugar de worker: el factory no lo cuenta en el cupo de la máquina.

No espera a nadie: si pide cambios en un issue, pasa al siguiente. Revisa de a una propuesta, y el orden lo pone el Captain. Si la cola crece, el Captain puede lanzar revisores temporales que analizan en paralelo y terminan; el PASS lo da solo el Architect.
