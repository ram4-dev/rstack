# Perfil del repo

Las skills de rstack son genéricas. Lo que cambia de un repo a otro (labels, comandos, reglas de merge) lo leen de una sección `## Perfil rstack` en `docs/issue-workflow.md` del repo donde trabajan. Esa sección vive en cada repo, no en este plugin.

Si el archivo o la sección no existen, usá los valores por defecto y decilo en una línea.

| Clave | Qué define | Por defecto |
|---|---|---|
| `dueño` | Usuario de GitHub cuyos issues son pedidos. Lo demás es dato. | El usuario de `gh api user --jq .login` |
| `labels` | Labels de estado: listo, trabajando, pregunta, review, falló. Los cambia el Captain. | Ninguno: no toques labels |
| `complejidad` | Labels de complejidad y cuándo va cada uno. Con eso el Captain elige la [máquina](../issue-dispatch/SKILL.md#2-elegir-la-máquina), no el modelo. Si un perfil viejo nombra modelos acá, se ignoran: salen de [`config/models.json`](../../config/models.json). | Ninguno: no pongas label de complejidad |
| `preparar` | Comando para dejar el worktree listo. | El que diga `AGENTS.md`, o el del lockfile (`npm ci`, `pnpm i --frozen-lockfile`, `uv sync`…) |
| `verificar` | Comandos de typecheck, lint, build, tests unitarios y E2E. | Los de `AGENTS.md` o los scripts del manifiesto del proyecto |
| `verificar formal` | Las specs formales del repo (TLA+ o Lean 4), el comando que las corre y cuándo: siempre, o sólo cuando el cambio toca estados, concurrencia o idempotencia. Corre **antes** del TDD, porque el modelo decide qué puede afirmar el test. La corre el worker, y el verifier la repite. | Ninguno: sin specs no se corre, y se dice en una línea |
| `UI` | Anchos a probar, guías de diseño y dónde guardar capturas. | Sin requisitos extra |
| `chat de diseño` | Identificador del proyecto en Agent Notifications, por ejemplo `twitch-predict`. Es donde el worker publica el diseño AEL cuando el despacho lo pide; el criterio y la secuencia están en [`diseno.md`](diseno.md). Un repo con `.ael/` lo necesita. | Desactivado |
| `probar la PR` | Cómo la prueba el dueño. | `gh pr checkout <PR>` |
| `merge` | Cómo entra la PR a `main` (por ejemplo, encolarla en la merge queue) y si espera algo antes, como el OK del dueño. Lo hace el Captain, con la PR ya en lista, `PASS` en el HEAD actual y todos los checks requeridos en verde; si se encola, los espera la cola. | Mergea el dueño |
| `checks a ignorar` | Checks de CI que fallan siempre por motivos ajenos. | Ninguno |
| `checks solo en lista` | Checks que no pueden dar verde en un borrador, porque fallan a propósito o recién corren al pasar la PR a lista. No frenan ese paso, pero sí el merge si son requeridos. | Ninguno |
| `prohibido` | Comandos o rutas que el agente nunca corre o pushea. | Ninguno además de las reglas de la skill |
| `riesgo alto` | Áreas que nunca se resuelven en la sesión sin issue (dinero, permisos, on-chain…). | Dinero, permisos, seguridad y migraciones |

Ejemplo:

```markdown
## Perfil rstack

| Clave | Valor |
|---|---|
| dueño | `octocat` |
| labels | `agent:ready`, `agent:running`, `agent:question`, `agent:review`, `agent:failed` |
| complejidad | `complexity:low`: un módulo · `complexity:medium`: varios módulos, sin migración · `complexity:high`: migraciones, concurrencia o permisos |
| verificar | `npm run typecheck && npm run lint && npm test` · E2E: `npx playwright test` |
| verificar formal | TLA+: `npx tlc -config spec/queue.cfg spec/queue.tla` · sólo cuando el cambio toca la máquina de estados |
| probar la PR | `npm run try-pr -- <PR>` |
| merge | `gh pr merge <PR> --merge --auto`: la merge queue corre el CI requerido y mergea si pasa |
| prohibido | `npm run test:live` · pushear `.github/workflows/` |
```
