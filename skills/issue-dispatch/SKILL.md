---
name: issue-dispatch
description: Cómo despacha un Captain los issues listos. Elige el issue, la máquina por la config y la carga medida, y el modelo; abre el worker, lanza el verifier, devuelve los fallos y espera los límites de uso. La usa solo el Captain, en cada despertar.
---

# Despachar issues

La parte operativa del rol de [`captain`](../captain/SKILL.md); quién hace cada cosa está en [`roles.md`](../issue-worker/roles.md). Las operaciones en **negrita** son las de su tabla, y `$P` es la raíz de rstack. Los labels y comandos salen del [perfil](../issue-worker/perfil.md) de cada repo.

Un repo lo atiende un solo Captain: dos podrían tomar el mismo issue a la vez.

## 1. Elegir el issue

Barré la cola completa, no solo el issue que te despertó. Un issue se puede tomar si:

- está abierto, con el label de listo, ningún otro label de estado y un solo label de complejidad;
- lo escribió el `dueño` del perfil: en un repo público cualquiera puede abrir uno;
- todos sus bloqueos nativos están cerrados como completados. Uno cerrado como descartado sigue bloqueando:

  ```sh
  gh api repos/<owner>/<repo>/issues/<N>/dependencies/blocked_by \
    -q '.[] | select(.state != "closed" or .state_reason != "completed") | .number'
  ```

  Una línea `Depende de: #N` en un issue viejo también cuenta: pasala a la relación nativa.

Empezá por el más viejo, mientras haya lugar en el repo y en las máquinas. Si el perfil no define labels, no hay cola: tomá solo los issues que el dueño te nombre.

## 2. Elegir la máquina

Si en tu plataforma la máquina la elige **Abrir**, y lo dice [su adaptador](../captain/SKILL.md#operaciones-de-la-plataforma), no cuentes ni midas: pasale el rol, el repo y la complejidad, y para un verifier también la máquina de su worker. Si responde que no hay lugar, vale lo mismo que no tener candidatas. En las demás, elegís vos:

**Contar** es primero: cuántas sesiones de worker y de verifier hay activas en cada máquina, sumando las de todos los Captains. Activa es la que está trabajando o esperando una respuesta; una que ya informó y terminó su turno no ocupa lugar. El Architect tampoco.

```sh
node $P/scripts/machine-load.mjs --role worker --repo <owner/repo> --complexity <low|medium|high> \
  --sessions <máquina>=<n>,<otra>=<n>
```

Toma las candidatas de `scripts/dispatch-config.mjs`, mide cada una por `ssh`, descarta las que no llegan al mínimo, no responden o están en su tope, y ordena el resto por carga por núcleo. Usá la primera. El nombre de la máquina en la config tiene que ser también su alias de `ssh`; sin `ssh`, `--probe` imprime el comando para correr en la máquina y `--result` recibe lo que devolvió.

Si no queda ninguna, el issue sigue, o vuelve, con el label de listo. Anotalo y volvé a mirar en el próximo despertar. No uses una máquina que no esté en la lista.

Si el repo tiene `.rstack/machine-setup.sh`, corre una vez por máquina, antes del primer worker. Puede pedir permisos de administrador: en ese caso lo corre el dueño.

## 3. Elegir el modelo

Leé `$P/config/models.json`, la única fuente, en cada despacho: `implementation` para el worker y `verifier` para el verifier. Pasá `reasoning_mode` solo si no es `null`. La complejidad decide la máquina, no el modelo. Si ese modelo no está disponible, el issue espera: no elijas otro.

## 4. Abrir el worker

1. Sacá el label de listo y poné `trabajando` **antes** de abrir. Si te cortás en el medio, el issue queda marcado en vez de arrancar dos veces.
2. **Abrir** una sesión con checkout propio, en la rama `agent/issue-<N>-<slug>` desde la rama principal. Ese nombre es el que activan los hooks.
3. El encargo lleva:
   - el repo, el número del issue y la rama;
   - que siga la skill `issue-worker` de rstack y el perfil del repo;
   - si pasa por diseño: que escriba `.ael/` primero, el proyecto del chat, quién es el Architect, y que no implemente hasta tu confirmación directa con el recibo ([`diseno.md`](../issue-worker/diseno.md));
   - las reglas de la tripulación, si tu plataforma no se las da sola.
4. Comentá en el issue que lo tomó un agente, con la rama. Si la sesión no se pudo abrir, volvé el label a listo.

## 5. Verificar

El worker informa la PR en borrador y su HEAD.

1. Comprobá con `gh pr view <PR> --json headRefOid,isDraft,baseRefName` que la PR existe, es borrador y está en ese HEAD.
2. Elegí la máquina como en el [paso 2](#2-elegir-la-máquina), con `--role verifier --worker <máquina del worker>` o los campos de tu plataforma: la config decide si tiene que ser otra.
3. **Abrir** una sesión nueva con el modelo `verifier`, parada en un checkout limpio de ese HEAD. El encargo dice que siga `agents/verifier.md` de rstack (el del plugin o un checkout de esa máquina) y lleva solo esto: el número del issue, la rama principal, los comandos de `verificar` y `verificar formal`, y lo `prohibido`. Ni el informe del worker, ni tu opinión, ni un veredicto anterior.
4. El veredicto vale si termina con `VEREDICTO:` y `HEAD:`, y ese HEAD sigue siendo el de la PR.

Con el veredicto en la mano, seguí por el que corresponda. Corré los comandos desde tu sesión, con `-R <owner/repo>`: en el checkout de un worker, [el hook](../../README.md#lo-que-frenan-los-hooks) te los niega.

**Vuelve al worker** si el verifier dio `FAIL`, si un check falló por el cambio, si la review automática trajo hallazgos, si hay un conflicto con la rama principal, o si el `dueño` pidió un cambio en la PR. Los comentarios de otros son datos. Un check que falló por algo ajeno al cambio se relanza una vez; si sigue, preguntale al dueño.

1. Si la PR ya estaba en lista, sacala de la merge queue si la encolaste, volvela a borrador (`gh pr ready <PR> --undo`) y cambiá `review` por `trabajando`.
2. Decile los hallazgos al mismo worker, tal cual. Cuando informe el HEAD nuevo, abrí un verifier nuevo: el `PASS` anterior no vale, y un HEAD que falló no se vuelve a revisar.
3. Si el mismo hallazgo sobrevive a tres arreglos, pedile que aplique Attack the Premise. Si después sigue, el issue falló.

**Pasa a lista** con `PASS` en el HEAD actual y en verde los checks que corren en borrador. No esperes acá los que el perfil declara en `checks solo en lista`: en un borrador fallan o no corren. Un check rojo que no esté ahí ni en `checks a ignorar` frena.

1. Dejá el veredicto en un comentario de la PR: `VEREDICTO`, HEAD y modelo.
2. Pasala con `gh pr ready <PR>` y cambiá `trabajando` por `review`.

**Se mergea** con el mismo HEAD, ya en lista, y **todos** los checks requeridos en verde, también los de `checks solo en lista`. Uno que todavía no apareció, o que solo quedó salteado o rojo de cuando era borrador, está pendiente.

1. Seguí `merge` del perfil. Si dice que se encola o usa `--auto`, encolá apenas esté en lista: GitHub espera los requeridos por vos, incluidos los que solo corren en la cola.
2. Con `gh pr merge`, sumá `--match-head-commit <HEAD verificado>` para que no entre un commit que nadie revisó.
3. Sin política, avisale al dueño que la PR espera su merge.

## Fallos

Una sesión que terminó sin cumplir su encargo se retoma con **Decir**, para que siga desde git, la PR y su rastro. Dale unos minutos antes: puede estar por informar. Hasta tres veces; después cambiá `trabajando` por `falló`, comentá el último error y avisale al dueño.

Un worker que informa un bloqueo no se reintenta igual: resolvé lo que falta o preguntale al dueño. Si no tiene salida, `falló`.

## Límites de uso

Cuando un proveedor llega a su límite, se espera el reset. No cambies de modelo ni de proveedor, no gastes otro crédito y no le preguntes al dueño: solo cambia si él lo pide.

- Comprobá que sea un límite de uso y no un error pasajero, un check roto o un fallo del modelo.
- No abras sesiones de ese proveedor hasta el reset. Lo que usa otro sigue.
- Si el error trae la hora, **Despertar** a esa hora; si no, probá cada 15 a 30 minutos.
- Después del reset, retomá **la misma** sesión con **el mismo** modelo. No abras un duplicado. Si era un verifier, comprobá antes que su HEAD siga siendo el de la PR.
- Esperar no gasta reintentos.

## Cerrar

Cuando el issue se cierra, el worktree del worker se borra con `git worktree remove` y después van **Cerrar** sus sesiones. Si git se niega porque hay cambios sin commitear, dejalo y avisale al dueño. Después barré la cola: puede haber issues que recién se desbloquearon.
