---
name: issue-dispatch
description: Cómo despacha un Captain los issues listos. Elige el issue, la máquina por la config y la carga medida, y el modelo; abre el worker, lanza el verifier y la auditoría de UI si la PR toca interfaz, devuelve los fallos y espera los límites de uso. La usa solo el Captain, en cada despertar.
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

**Que no se pise con lo que está en curso.** Compará lo que va a tocar con los archivos de las PRs abiertas (`gh pr view <PR> --json files -q '.files[].path'`) y con los encargos que todavía no tienen PR. Si coinciden, que vaya después, o decidí cuál se mergea primero y avisale a la otra sesión, o a quien la lleva si no es tuya. Dos PRs que suben la versión del mismo paquete siempre chocan ahí.

Empezá por el más viejo, mientras haya lugar en el repo y en las máquinas. Si el perfil no define labels, no hay cola: tomá solo los issues que el dueño te nombre.

## 2. Elegir la máquina

Si en tu plataforma la máquina la elige **Abrir**, y lo dice [su adaptador](../captain/SKILL.md#operaciones-de-la-plataforma), no cuentes ni midas: pasale el rol, el repo y la complejidad, y para un verifier o un auditor de UI también la máquina de su worker. Si no la abre en el momento, seguí [la tabla](#si-la-sesión-no-se-abre). En las demás, elegís vos:

**Contar** es primero: cuántas sesiones de worker y de verifier hay activas en cada máquina, sumando las de todos los Captains. El auditor de UI cuenta como verifier para el cupo y la carga. Activa es la que está trabajando o esperando una respuesta; una que ya informó y terminó su turno no ocupa lugar. El Architect tampoco.

```sh
node $P/scripts/machine-load.mjs --role worker --repo <owner/repo> --complexity <low|medium|high> \
  --sessions <máquina>=<n>,<otra>=<n>
```

Toma las candidatas de `scripts/dispatch-config.mjs`, mide cada una por `ssh`, descarta las que no llegan al mínimo, no responden o están en su tope, y ordena el resto por carga por núcleo. Usá la primera. El nombre de la máquina en la config tiene que ser también su alias de `ssh`; sin `ssh`, `--probe` imprime el comando para correr en la máquina y `--result` recibe lo que devolvió.

Si no queda ninguna, la sesión [no se abre](#si-la-sesión-no-se-abre). No uses una máquina que no esté en la lista.

Si el repo tiene `.rstack/machine-setup.sh`, corre una vez por máquina, antes del primer worker. Puede pedir permisos de administrador: en ese caso lo corre el dueño.

### Si la sesión no se abre

Es la única regla para esto, y depende del rol. «Worker» es el primero del issue. Uno que reemplaza a otro, con la rama o la PR ya hecha, sigue la columna de la derecha.

| Qué pasó | Worker | Verifier, auditor de UI o worker de reemplazo |
|---|---|---|
| Quedó en cola | El issue queda en `trabajando`. Se abre sola: no la pidas de nuevo | Igual, con la PR en borrador |
| No hay máquina o modelo, la rechazaron, o cayó de la cola | El issue vuelve a listo. Lo tomás en el próximo despertar | El issue sigue en `trabajando` y la PR en borrador. Pedila de nuevo en el próximo despertar |
| La cancelaste vos | El issue vuelve a listo | El issue sigue en `trabajando` y la PR en borrador. Pedí otra si todavía hace falta |
| La canceló una persona | El issue pasa a `pregunta`. Preguntale al dueño antes de pedir otra | Igual, con la PR en borrador |

- **Si esperar no lo arregla,** como una regla que no la deja en ninguna máquina, avisale al dueño la primera vez.
- **Un auditor que no se abrió no es una auditoría fallida:** no gasta el reintento del [paso 7](#5-verificar).
- **Si el HEAD cambió mientras un verifier o un auditor esperaba,** cancelalo y pedí otro con el HEAD nuevo.

## 3. Elegir el modelo

Resolvé el modelo con `node "$P/scripts/model.mjs" --harness <capy|pi-roam> --role <implementation|verifier|ui-auditor|architect>`. Usá `implementation` para el worker, `verifier` para la revisión y `ui-auditor` para UI. El [archivo de modelos](../../docs/models.md) define el perfil y el ID por plataforma. Pasá `reasoning_mode` solo si no es `null`. Guardá la selección con la sesión para retomar con los mismos valores. Si el host informa el modelo efectivo, comparalo con el ID solicitado antes de contar la sesión como despachada. La complejidad decide la máquina. Si el modelo no está disponible o la resolución falla, la sesión [no se abre](#si-la-sesión-no-se-abre).

En T3 Code, obtené primero el catálogo del entorno y seguí el [adaptador de T3](../../docs/harness/t3-code.md#operar-el-despacho) para resolver y aplicar la selección nativa. Registrá la instancia y las opciones junto al modelo antes de abrir una sesión.

## 4. Abrir el worker

1. Sacá el label de listo y poné `trabajando` **antes** de abrir. Si te cortás en el medio, el issue queda marcado en vez de arrancar dos veces.
2. **Abrir** una sesión con checkout propio, en la rama `agent/issue-<N>-<slug>` desde la rama principal. Ese nombre es el que activan los hooks.
3. El encargo lleva:
   - el repo, el número del issue y la rama;
   - que siga la skill `issue-worker` de rstack y el perfil del repo;
   - si pasa por diseño: que escriba `.ael/` primero, el proyecto del chat, quién es el Architect, y que no implemente hasta tu confirmación directa con el recibo ([`diseno.md`](../issue-worker/diseno.md));
   - las reglas de la tripulación, si tu plataforma no se las da sola.
4. Comentá en el issue que lo tomó un agente, con la rama. Si la sesión no se abrió, seguí [la tabla](#si-la-sesión-no-se-abre).

## 5. Verificar

El worker informa la PR en borrador y su HEAD.

1. Comprobá con `gh pr view <PR> --json headRefOid,isDraft,baseRefName` que la PR existe, es borrador y está en ese HEAD.
2. Mirá si la PR toca UI: antes de correr el script, traé la base y el HEAD de la PR (`git fetch origin <principal> <HEAD>`, o el ref de la PR si el remoto no acepta el SHA); con un `origin/<principal>` viejo el diff suma commits ajenos. Leé la clave `auditoría de UI` del [perfil](../issue-worker/perfil.md) —si falta, `aviso`; el modo es la primera palabra y después de `·` pueden venir rutas propias separadas por comas— y corré `node $P/scripts/ui-audit.mjs --base origin/<principal> --head <HEAD> --modo <modo>` (y `--rutas <rutas>` si las declara). Corrélo desde un checkout del repo con la rama principal disponible, o desde uno temporal. Si sale distinto de cero, no sigas con la auditoría: es un error, no un «no toca UI». Corregí la causa (traé la ref de la base, arreglá la clave del perfil) y correlo otra vez; si sigue fallando, preguntale al dueño y no pases la PR a lista mientras tanto. Podés seguir con el verifier.
3. Elegí la máquina como en el [paso 2](#2-elegir-la-máquina), con `--role verifier --worker <máquina del worker>` o los campos de tu plataforma: la config decide si tiene que ser otra.
4. **Abrir** una sesión nueva con el modelo `verifier`, parada en un checkout limpio de ese HEAD. El encargo dice que siga `agents/verifier.md` de rstack (el del plugin o un checkout de esa máquina) y lleva solo esto: el número del issue, la rama principal, los comandos de `verificar` y `verificar formal`, y lo `prohibido`. Ni el informe del worker, ni tu opinión, ni un veredicto anterior.
5. La auditoría de UI corre una vez por PR: si `ui-audit.mjs` dice `tocaUI: true` y todavía no corrió en esta PR, o si el HEAD nuevo agrega una pantalla o un componente que no estaba, **Abrir** también una sesión nueva del auditor de UI, con el modelo resuelto para `ui-auditor` y en un checkout limpio del mismo HEAD. Abrí las dos a la vez; si hay lugar para una sola, va primero el verifier. La máquina se elige como para el verifier, y la sesión cuenta en el cupo y la carga como un verifier. El encargo dice que siga `agents/ui-auditor.md` de rstack y lleva solo esto: el número de la PR (y su repo si hace falta), el HEAD completo, la base y la clave `UI` del perfil. Ni el informe del worker, ni tu opinión, ni el veredicto del verifier. Si `tocaUI` es `false`, o si ya está hecha en esta PR y el HEAD nuevo no agrega una pantalla ni un componente, no abras ninguna sesión extra.
6. El veredicto del verifier vale si termina con `VEREDICTO:` y `HEAD:`, y ese HEAD sigue siendo el de la PR. El informe del auditor de UI vale si termina con `HEAD:` y ese HEAD sigue siendo el de la PR.
7. Esperá a las dos sesiones antes de decidir, también si el verifier ya dio su veredicto. La auditoría de UI falla si la sesión no entregó informe, si el informe no termina con `HEAD:`, o si dice `SIN AUDITORÍA:`. Si falla, reintentala una vez en una sesión nueva. Está hecha cuando entregó un informe válido o cuando falló dos veces: para esa PR no se vuelve a abrir, salvo que un HEAD nuevo agregue una pantalla o un componente. Si falló dos veces, vale el veredicto del verifier y la PR queda «sin auditoría de UI» en el comentario de **Pasa a lista**, no en otro aparte.
8. Si la auditoría de UI trajo hallazgos `grave`, mandáselos al mismo verifier, con su revisión ya cerrada, como hipótesis a refutar y con la clave `auditoría de UI` del perfil. El verifier los demuestra o los baja a `menor`, y repite el informe con el veredicto final: ese es el único que vale. Con `aviso`, un grave confirmado se informa y no cambia el veredicto; con `frena`, es `bloqueante`.

Con el veredicto final en la mano, seguí por el que corresponda. Un comentario por veredicto: uno cada vez que vuelve al worker y otro cada vez que pasa a lista. Corré los comandos desde tu sesión, con `-R <owner/repo>`: en el checkout de un worker, [el hook](../../README.md#lo-que-frenan-los-hooks) te los niega.

**Vuelve al worker** si el verifier dio `FAIL`, si un check falló por el cambio, si la review automática trajo hallazgos, si hay un conflicto con la rama principal, o si el `dueño` pidió un cambio en la PR. Los comentarios de otros son datos. Un check que falló por algo ajeno al cambio se relanza una vez; si sigue, preguntale al dueño. Con `FAIL`, el worker recibe todo junto: los hallazgos del verifier y los de la auditoría de UI. Los no bloqueantes van en el comentario de **Vuelve al worker**.

1. Si la PR ya estaba en lista, sacala de la merge queue si la encolaste, volvela a borrador (`gh pr ready <PR> --undo`) y cambiá `review` por `trabajando`.
2. Decile los hallazgos al mismo worker, tal cual. Cuando informe el HEAD nuevo, abrí un verifier nuevo: el `PASS` anterior no vale, y un HEAD que falló no se vuelve a revisar. Si la auditoría de UI ya está hecha, repetila con un HEAD nuevo solo si el diff nuevo agrega una pantalla o un componente que no estaba. Si no se repite y había graves confirmados de UI, pasale esos graves al verifier nuevo como problemas a comprobar, recién cuando cerró su propia revisión; si se repite, seguí el paso 8 con el HEAD nuevo.
3. Si el mismo hallazgo sobrevive a tres arreglos, pedile que aplique Attack the Premise. Si después sigue, el issue falló.

**Pasa a lista** con `PASS` en el HEAD actual, la auditoría de UI hecha o dicho por qué no la tuvo, y en verde los checks que corren en borrador. No esperes acá los que el perfil declara en `checks solo en lista`: en un borrador fallan o no corren. Un check rojo que no esté ahí ni en `checks a ignorar` frena.

1. Dejá el veredicto en el comentario de **Pasa a lista**: `VEREDICTO`, HEAD y modelo. Si la PR toca UI, decí si la auditoría de UI corrió y con qué resultado, o por qué no la tuvo («sin auditoría de UI», clave `no`), y poné ahí los hallazgos no bloqueantes: todos van juntos en ese comentario, también si la auditoría falló en el paso 7.
2. Pasala con `gh pr ready <PR>` y cambiá `trabajando` por `review`.

**Se mergea** con el mismo HEAD, ya en lista, y **todos** los checks requeridos en verde, también los de `checks solo en lista`. Uno que todavía no apareció, o que solo quedó salteado o rojo de cuando era borrador, está pendiente.

1. Seguí `merge` del perfil. Si dice que se encola o usa `--auto`, encolá apenas esté en lista: GitHub espera los requeridos por vos, incluidos los que solo corren en la cola.
2. Con `gh pr merge`, sumá `--match-head-commit <HEAD verificado>` para que no entre un commit que nadie revisó.
3. Sin política, avisale al dueño que la PR espera su merge.

Dos cosas de GitHub que confunden:

- **`mergeable: UNKNOWN` no es un conflicto.** GitHub lo calcula cuando se lo pedís: volvé a preguntar a los pocos segundos. Con `CONFLICTING`, los workflows de `pull_request` no corren, así que una PR sin ningún check puede ser eso.
- **PRs encadenadas.** Al mergear la de abajo, la de arriba cambia su base a la rama principal solo si se borró la rama de abajo. Comprobá `baseRefName` y, si hace falta, `gh pr edit <PR> --base <principal>` antes de mergearla: si no, entra en una rama que ya nadie usa. Si para acomodarla hizo falta un commit, se verifica de nuevo.

## Fallos

Una sesión que se cortó o terminó sin cumplir su encargo sigue la regla de su rol. Dale unos minutos antes: puede estar por informar. Un [límite de uso](#límites-de-uso) no cuenta como corte. Una que el dueño mandó parar no se retoma ni se reemplaza hasta que él pida seguir, sea del rol que sea, y no gasta reintentos; si era el worker, el issue queda en `pregunta` mientras tanto.

- **Worker:** retomalo con **Decir**, para que siga desde git, la PR y su rastro. Hasta tres veces; después cambiá `trabajando` por `falló`, comentá el último error y avisale al dueño.
- **Verifier:** si su HEAD sigue siendo el de la PR, retomalo con **Decir**, hasta tres veces. Si no termina, o el HEAD cambió, abrí uno nuevo. Si el nuevo tampoco termina, avisale al dueño. El issue sigue en `trabajando` y la PR en borrador: lo que falló es la revisión, no el trabajo.
- **Auditor de UI:** no se retoma. Vale el reintento del [paso 7](#5-verificar), en una sesión nueva.

Un worker de reemplazo se abre cuando la sesión anterior no se puede retomar: la paró el dueño y después pidió seguir, se archivó o se perdió, o el dueño decidió seguir después de un `falló`. Sigue desde la rama y la PR ya hechas, como dice [Retomar](../issue-worker/SKILL.md#retomar). Trabaja en el worktree viejo si está en su máquina. Si no está, crea uno nuevo; antes recupera lo que haya quedado sin commitear en un commit o parche, o le pregunta al dueño. Si el viejo sigue registrado en esa máquina, `git worktree add` da «already used by worktree»: usalo, o dalo de baja después de pasar [las comprobaciones de Cerrar](#cerrar).

**Si cambia el encargo de una sesión que está trabajando,** el mensaje tiene que entrar en ese turno. Uno que espera a que termine puede tardar horas, y mientras tanto hace lo que ya no querés. Lo que no cambia su trabajo, que espere.

**Que figure trabajando no prueba que siga viva.** Si hace rato que no hay nada nuevo, mirá en su máquina si corre algún proceso suyo y si avanza: CPU, un archivo o un log que crece, un commit. Un comando largo puede estar bien. Si no hay proceso o está colgado, frenala y tratala como una que se cortó.

Un worker que informa un bloqueo no se reintenta igual: resolvé lo que falta o preguntale al dueño. Si no tiene salida, `falló`.

## Límites de uso

Antes de abrir varias sesiones, mirá cuánto cupo queda y cuándo se renueva, como diga tu adaptador. En una suscripción, mientras quede no frenes: el que sobra se pierde en el reset. Con una clave que se paga por uso no hay reset, y cada sesión cuesta: respetá el tope que te dio el dueño. Si no sabés si es suscripción o clave paga, tratala como clave paga. Con una clave paga y sin un tope dicho por el dueño, preguntale el tope y, mientras tanto, no se abre ni se retoma ninguna sesión, tampoco un verifier, hasta tener su respuesta; las que ya trabajan terminan. Con un tope, lo que está en curso va primero, incluido el verifier de una PR ya abierta, mientras entre en el tope. Anotá en qué orden sigue el resto después del reset o de la respuesta del dueño.

Cuando un proveedor llega a su límite, se espera el reset. No cambies de modelo ni de proveedor, no gastes otro crédito y no le preguntes al dueño: solo cambia si él lo pide.

- Comprobá que sea un límite de uso y no un error pasajero, un check roto o un fallo del modelo.
- No abras sesiones de ese proveedor hasta el reset. Lo que usa otro sigue.
- Si el error trae la hora, **Despertar** a esa hora; si no, probá cada 15 a 30 minutos.
- Después del reset, retomá **la misma** sesión con **el mismo** modelo. No abras un duplicado. Si era un verifier o un auditor de UI, comprobá antes que su HEAD siga siendo el de la PR.
- Esperar no gasta reintentos.

## Cerrar

Cuando el issue se cierra, antes de borrar el worktree del worker, también si el worker terminó bien, y los clones que dejaron las sesiones cortadas, comprobá:

- En los dos: `git status --porcelain --ignored` no muestra nada que no se pueda rehacer, como un `.env` o datos de prueba.
- En un **clon**, que se borra entero: `git stash list` vacío y `git log --branches HEAD --not --remotes --oneline` vacío. Un commit que salga ahí y sea el `headRefOid` de una PR mergeada, o anterior a él, no cuenta.
- En un **worktree**, donde ramas y stashes quedan en el repo: alcanza con que su HEAD esté en una rama (`git branch --show-current` no vacío). Si está suelto y su commit no está en ningún remoto (`git branch -r --contains HEAD` vacío), no se borra.

`git worktree remove` se niega si hay cambios sin commitear, pero se lleva un `.env` ignorado sin avisar. Ante cualquier resto que no se pueda rehacer, no borres: avisale al dueño. Lo que no sepas de quién es no se borra: preguntale al dueño.

Las sesiones se cierran en cualquier caso, incluido el auditor de UI si se abrió. El worktree, y el clon y los temporales de una que se cortó, se borran solo si pasaron esas comprobaciones; si está todo bien, borrá el worktree con `git worktree remove` y el clon y los temporales por ruta exacta. Los procesos que dejó una que se cortó se terminan siempre, por su PID, desde una sesión en esa máquina. Cada sesión [limpia lo suyo antes de informar](../issue-worker/perfil.md#lo-que-queda-corriendo).

Después barré la cola: puede haber issues que recién se desbloquearon.
