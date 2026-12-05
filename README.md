# rstack

Nuestro flujo de issues, encima de [pstack](../pstack/) de poteto. pstack aporta los principios y los playbooks; rstack agrega cómo partimos el trabajo en issues y cómo un agente resuelve cada uno.

| Pieza | Para qué |
|---|---|
| [`/rstack:plan-issues`](skills/plan-issues/SKILL.md) | Dimensiona un problema y decide si se hace en la sesión o en issues. Un cambio acoplado tiene un solo dueño; el contrato compartido va primero, como código. |
| [`/rstack:issue-worker`](skills/issue-worker/SKILL.md) | Resuelve un issue por etapas: research, diseño, specs, implementación, review, tests y PR. |
| [`/rstack:rpi-research-design`](skills/rpi-research-design/SKILL.md) | Research y discusión de diseño al estilo HumanLayer. |
| [`rstack:factory-*`](agents/) | Los subagentes de cada etapa del worker. |
| [`factory/`](factory/README.md) | `issue-factory`: en una VM, convierte issues con `agent:ready` de uno o varios repos en threads de T3 Code que corren el worker. |

## Flujo

El verde marca lo que viene de pstack; el naranja, la única pregunta al usuario.

```mermaid
flowchart TD
  P([Problema o feature]) --> U["<b>plan-issues</b> · Entender<br/>dueño de cada estado, duplicados,<br/>dudas que se resuelven corriendo algo"]
  U --> D{"¿Un módulo, ≤5 archivos,<br/>sin riesgo alto ni<br/>decisiones abiertas?"}
  D -- sí --> S["En la sesión<br/>playbook Feature o Bug fix<br/>de pstack"] --> PR
  D -- no --> C["Partir · checkpoint de 4 puntos<br/>un cambio acoplado = un dueño<br/>contrato primero, como código"]
  C --> I["Crear issues<br/>labels del perfil del repo"]
  I --> W0["<b>issue-worker</b> · Preparar<br/>perfil, autor = dueño"]
  W0 --> T{"Tamaño"}
  T -- "chico: sin 01 ni 03,<br/>un solo 05-spec" --> R
  T -- "completo: 01 a 06" --> R
  T -- bug --> RB["Reproducir en la<br/>superficie real"] --> R
  R["Research · factory-researcher ×1–4<br/>solo estado actual"] --> DD["Diseño · factory-architect<br/>clasifica cada duda"]
  DD --> Q{"¿Cómo se resuelve?"}
  Q -- corriendo algo --> PT["Prototipo descartable"] --> DT
  Q -- se deduce del repo --> DT["Decisiones tomadas"]
  Q -- producto, dinero,<br/>datos o seguridad --> AQ["AskUserQuestion<br/>label pregunta"] --> DT
  DT --> SP["Specs · forma de los datos,<br/>dos formas si cruza módulos,<br/>CA → test, tareas"]
  SP --> IM["Implementación · factory-implementer<br/>uno por grupo acoplado<br/>test primero si es barato"]
  IM --> RV["Review · factory-reviewer"]
  RV --> TS["Tests · factory-tester<br/>suite + superficie real"]
  TS --> OK{"¿Todo verde y sin<br/>hallazgos bloqueantes?"}
  OK -- no --> L{"¿Misma falla<br/>3 veces?"}
  L -- no --> IM
  L -- sí --> R
  OK -- sí --> PR["PR · formato Opening a PR<br/>Why … Verification"]
  PR --> MG([Merge según el perfil<br/>la cola corre el CI requerido])
  classDef ps stroke:#16a34a,stroke-width:2px
  classDef ask stroke:#f59e0b,stroke-width:2px
  class S,PT ps
  class AQ ask
```

Lo que cambia por repo (labels, modelos por complejidad, comandos de test, cómo se prueba y se mergea una PR) no vive acá: cada repo lo declara en una sección `## Perfil rstack` de su `docs/issue-workflow.md`. Las claves y sus valores por defecto están en [`skills/issue-worker/perfil.md`](skills/issue-worker/perfil.md).

Atribuciones y licencias de lo adaptado: [`NOTICE.md`](NOTICE.md).

## Instalar

```sh
claude plugin marketplace add ram4-dev/pstack
claude plugin install rstack@cursor-plugins
```

O desde Claude Code: `/plugin marketplace add ram4-dev/pstack` y `/plugin install rstack@cursor-plugins`. Instala pstack solo, porque rstack lo declara como dependencia. Reiniciá Claude Code para que aparezcan las skills.

El marketplace se llama `cursor-plugins` porque es el nombre que trae el `marketplace.json` de upstream; cambiarlo haría chocar cada merge. No agregues también `cursor/plugins` como marketplace en la misma máquina: tendría el mismo nombre.

Si tenías copias sueltas en `~/.claude/skills/plan-issues` o `~/.claude/skills/rpi-research-design`, borralas después de instalar: si no, Claude ve las dos versiones.

## Cambiar rstack

1. Editá `rstack/` en una rama y subí `version` en [`.claude-plugin/plugin.json`](.claude-plugin/plugin.json). Claude Code solo ve una actualización si cambia la versión.
2. Validá: `claude plugin validate rstack`.
3. PR contra el fork, nunca contra upstream: `gh pr create --repo ram4-dev/pstack --base main`.
4. Después del merge, en cada máquina:

   ```sh
   claude plugin marketplace update cursor-plugins
   claude plugin update rstack@cursor-plugins
   ```

   y reiniciá Claude Code.

## Traer cambios de upstream

`origin` es `ram4-dev/pstack` y `upstream` es `cursor/plugins`. Nunca pushees a `upstream`.

```sh
git fetch upstream
git switch -c sync/upstream-$(date +%Y%m%d) origin/main
git merge upstream/main
```

- Nuestros cambios fuera de `rstack/` son solo la entrada `rstack` de `.claude-plugin/marketplace.json`. Si ese archivo choca, quedate con lo de upstream y volvé a agregar la entrada al final de `plugins`.
- No edites `pstack/` ni `harness/`: son de upstream. `harness/pstack/claude-code/` lo genera upstream con `node scripts/generate-pstack-harness-trees.mjs`; si el merge lo deja desactualizado, corré `node scripts/generate-pstack-harness-trees.mjs --check` y regeneralo.
- Abrí la PR con `gh pr create --repo ram4-dev/pstack --base main`. Al mergearla, pstack se actualiza en cada máquina con `claude plugin marketplace update cursor-plugins` y `claude plugin update pstack@cursor-plugins`.
