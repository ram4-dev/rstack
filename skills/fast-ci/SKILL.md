---
name: fast-ci
description: Mide y acelera el CI de un repo pensando en el loop del agente. Busca dónde se va el tiempo, paraleliza sin romper los checks obligatorios, saca los retries que esconden tests inestables, baja el costo de los runners caros y deja un check rápido local. Usala cuando Rama pida "acelerá el CI", "el CI tarda mucho", "por qué se gastan los minutos de Actions", o cuando un agente se pase más tiempo esperando checks que trabajando.
---

# CI rápido para agentes

Un agente no se va a hacer un café mientras el CI corre: se queda esperando, gasta contexto y no puede seguir hasta saber si su cambio funciona. Y el CI es lo único que le dice qué está mal: cada check es contexto que le das. Esta skill baja el tiempo de cada corrida sin perder cobertura y convierte lo que solo sabe el dueño en checks.

Se basa en [De 10 minutos a menos de 2](https://x.com/galfrevn/status/2132581022613332091) (Valentín Galfré) y en lo que aprendimos al aplicarlo en twitch-predict, voice-os, r4code y rstack.

## 0. Medí antes de tocar

Sin números no hay PR. Juntá esto de las últimas corridas exitosas del workflow que bloquea los merges:

```sh
R=owner/repo
gh run list -R $R --limit 40 --json workflowName,conclusion,createdAt,updatedAt \
  -q 'group_by(.workflowName)[]|"\(.[0].workflowName): n=\(length) avg=\(map((.updatedAt|fromdate)-(.createdAt|fromdate))|add/length|floor)s fails=\(map(select(.conclusion=="failure"))|length)"'
ID=$(gh run list -R $R --workflow ci.yml --status success --limit 1 --json databaseId -q '.[0].databaseId')
gh run view $ID -R $R --json jobs -q '.jobs[]|"== \(.name)", (.steps[]|"  \((.completedAt|fromdate)-(.startedAt|fromdate))s \(.name)")'
```

- **El camino crítico es el job más largo**, no la suma. Optimizar un job que no es el más lento no baja el tiempo de pared.
- **La duración de una corrida incluye la cola.** Si una corrida tardó 18 minutos y sus jobs suman 2, el problema es la espera de runners (macOS, concurrencia de la cuenta) o la facturación, no el código.
- **Mirá las fallas de pocos segundos.** `gh run view <id>` con "The job was not started because recent account payments have failed or your spending limit needs to be increased" quiere decir que la cuenta se quedó sin minutos. Eso solo lo resuelve el dueño; vos podés bajar el consumo.
- Visibilidad y runners: `gh repo view $R --json visibility`. En un repo público, los runners Linux estándar tienen 4 vCPU y son gratis. En uno privado tienen 2 vCPU y se cobran por minuto, con multiplicadores: Windows ×2 y macOS ×10.
- Checks obligatorios: `gh api repos/$R/rulesets` y, en cada id, `.rules[]|select(.type=="required_status_checks")`. Anotá los nombres exactos: ningún cambio tiene que dejar uno sin reportar.

## 1. Lo barato primero

En este orden, porque cada uno es un cambio chico y se mide solo:

1. **Workers.** Jest usa núcleos − 1 (en un runner de 2 vCPU, un solo worker). Playwright con `workers: 1` corre todo en fila. Si los tests comparten estado (un puerto fijo, archivos de fixture, una base), no subas los workers: **partí en shards de runners** (`--shard i/N` en una matriz). Cada runner tiene su propia base y su propio server, así que mantenés el aislamiento. Elegí N con las duraciones reales por archivo: los shards de Playwright se reparten por archivo, no por tiempo, así que el más lento es el que manda.
2. **Una sola corrida de la suite.** Si hay un job aparte que vuelve a correr todo para sacar coverage, sacá el coverage en la misma corrida.
3. **Pasos independientes en paralelo.** Dos exploraciones, dos builds de imagen o lint y tests que corren uno detrás del otro en el mismo job pueden ir a jobs distintos.
4. **Concurrency con cancel-in-progress** en los PRs: `group: ci-${{ github.workflow }}-${{ github.ref }}`. Con agentes que pushean cada pocos minutos, evita una fila de corridas que nadie va a mirar.
5. **Lo que no depende del sistema operativo, una sola vez.** Formato, type-check y lint corren en Linux; la matriz de sistemas operativos corre solo lo que cambia por plataforma.

## 1b. Runners propios cuando los minutos se pagan

En un repo privado, los jobs Linux pueden correr en nuestras VPS con un runner self-hosted. No gastan minutos de Actions (GitHub postergó sin fecha el cargo de USD 0,002/min) y corren aunque la cuenta tenga los hosted bloqueados por facturación. Nunca en repos públicos: ahí los hosted ya son gratis, y un runner propio correría código de PRs de forks en la VPS.

- Va en una VPS con disco, con un usuario propio sin sudo (`ci-runner`) y no en el usuario de los runners de review, que tiene claves. Registralo con un label por repo (`--labels voice-os`) y como servicio (`svc.sh install ci-runner`). El job pide `runs-on: [self-hosted, voice-os]`.
- Ubuntu 24.04 restringe los user namespaces con AppArmor. Electron y Chrome abortan con "SUID sandbox helper … not configured correctly". La solución es un perfil en `/etc/apparmor.d/` que dé `userns` solo al binario del workspace del runner, no apagar el sandbox.
- Un runner corre un job a la vez: con varios jobs Linux, o registrás más runners o aceptás que se encolen.
- macOS y Windows no tienen VPS. Corrélos después de un check Linux que pase, para no gastar minutos ×10 en un PR roto.

## 2. Gates: reorganizá sin tocar el ruleset

Cuando un job pasa a ser una matriz, su nombre cambia (`Playwright 1/5`, …) y el check obligatorio deja de reportarse. No toques el ruleset: agregá un job que se llame igual que el check de siempre, que dependa de la matriz y falle si algo falló.

```yaml
  playwright:
    name: Playwright            # el nombre exacto que pide el ruleset
    needs: e2e
    if: always()
    runs-on: ubuntu-24.04
    timeout-minutes: 2
    steps:
      - run: test "${{ needs.e2e.result }}" = success
```

`if: always()` es obligatorio: sin eso, si un shard falla, el gate queda "skipped" y GitHub lo toma como aprobado.

**Filtro por rutas, solo con gate.** `paths-ignore` en el trigger hace que el workflow no arranque, y entonces los checks obligatorios no se reportan nunca: el PR queda bloqueado. Si hay checks obligatorios, filtrá dentro del workflow (un job `changes` que decide y un gate que acepta "skipped"). Usá `paths-ignore` directo solo cuando el repo no tenga checks obligatorios.

## 3. Nada de retries

Un test que falla a veces es una trampa para el agente: lo ve en rojo, asume que rompió algo y se pone a "arreglar" código que estaba bien. Un retry lo esconde hasta que alguien lo hereda.

1. Buscá retries: `retries:`, `retry:`, `jest.retryTimes`, `--retries` en configs y workflows.
2. Antes de sacarlo, buscá qué estaba escondiendo: `gh run view <id> --log | grep -E "[0-9]+ flaky|retry #"` en las últimas corridas.
3. Reproducí la inestabilidad en local, con carga: `npx playwright test <archivo> -g "<test>" --repeat-each 20 --retries 0` (con `xvfb-run -a` si es Electron en Linux). Una falla en 5 a 20 corridas alcanza para confirmarla.
4. Arreglá la causa (una carrera en la app, un timeout de una herramienta de testing que se queda corto con todos los workers ocupados), volvé a correr el `--repeat-each` y recién ahí sacá el retry.
5. No te quedes con la primera hipótesis: instrumentá. Un log con timestamps de los eventos que importan (foco, show, el check que falla) te dice qué pasó realmente. En voice-os parecía un blur tardío de X11, pero era el `show()` de arranque llegando 4 s tarde porque el test empezaba antes de `ready-to-show`. Para reproducir con carga, corré el `--repeat-each` con dos loops de CPU de fondo.

## 4. Antes de optimizar, borrá

Menos código es menos lint, tipos, tests y build. Y el código muerto confunde a los modelos: un agente que busca cómo se hace algo copia la versión abandonada. Corré `npx knip` (en JS/TS), revisá a mano cada hallazgo y dejá Knip en el CI para que no vuelva a acumularse.

## 5. Herramientas rápidas, sin migrar a ciegas

- Lint y tipos son puro CPU: oxlint en lugar de ESLint (comparando regla por regla y con la herramienta de migración) y TypeScript 7 (`tsgo`) como alias **solo para el type-check**, mientras el build y el editor siguen con la versión estable.
- Fijá el tope de warnings en el número actual (`--max-warnings N`): un agente no va a limpiar 300 warnings por iniciativa propia, pero tampoco va a poder agregar el 301.
- No cambies de test runner sin medirlo con la suite completa. En el artículo, Vitest fue entre 3 y 5 veces más lento que Jest, y Bun se colgó por mocks que se filtraban entre archivos. Casi siempre el runner andaba bien y estaba mal usado.

## 6. Convertí lo que sabe el dueño en checks

Cada límite que no está escrito en el repo es un error que el agente va a cometer: el tamaño máximo del deploy, un endpoint que no se puede llamar desde el build, una migración que tiene que funcionar con el código anterior. Agregá un paso que lo mida y falle con el número adentro, antes del deploy. Ese mensaje de error es justo lo que el agente lee cuando mira si su PR pasó.

## 7. El loop local

El agente corre el type-check y el lint decenas de veces por tarea. Dejale:

- Un `check:fast` en `package.json` con lint, tipos y solo los tests relacionados con lo que cambió (`jest --findRelatedTests`, `vitest related` o el equivalente), documentado en el `AGENTS.md` del repo para que lo corra en cada cambio en lugar de la suite entera.
- Si el linter tarda milisegundos por archivo, un hook después de cada edición, así el agente ve el error en el mismo turno.

## 8. Cómo entregarlo

- Un PR por repo, con los números de antes (camino crítico, job por job) y el resultado esperado, y después el resultado medido en el CI del propio PR.
- Si el PR toca `.github/workflows/` de rstack, lo mergea Rama (ver AGENTS.md de su scope): dejalo en verde y explicá qué cambia en el control.
- En repos que son forks con upstream activo (r4code ← t3code), no reescribas el CI de upstream: aplicá lo que falte con el menor diff posible o dejalo documentado.
- Lo que solo puede resolver el dueño (facturación, el límite de gasto, branch protection) va en el reporte. No le pidas pasos que puedas medir vos.
