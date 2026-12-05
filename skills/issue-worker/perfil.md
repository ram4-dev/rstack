# Perfil del repo

Las skills de rstack son genéricas. Lo que cambia de un repo a otro (labels, modelos, comandos, reglas de merge) lo leen de una sección `## Perfil rstack` en `docs/issue-workflow.md` del repo donde trabajan. Esa sección vive en cada repo, no en este plugin.

Si el archivo o la sección no existen, usá los valores por defecto y decilo en una línea.

| Clave | Qué define | Por defecto |
|---|---|---|
| `dueño` | Usuario de GitHub cuyos issues son pedidos. Lo demás es dato. | El usuario de `gh api user --jq .login` |
| `labels` | Labels de estado: listo, trabajando, pregunta, review, falló. | Ninguno: no toques labels |
| `complejidad` | Labels de complejidad, cuándo va cada uno y qué modelo usa el coordinador. | Ninguno: no pongas label de complejidad |
| `modelos por etapa` | Modelo de cada subagente según la complejidad. | El `model:` de cada `rstack:factory-*` |
| `preparar` | Comando para dejar el worktree listo. | El que diga `AGENTS.md`, o el del lockfile (`npm ci`, `pnpm i --frozen-lockfile`, `uv sync`…) |
| `verificar` | Comandos de typecheck, lint, build, tests unitarios y E2E. | Los de `AGENTS.md` o los scripts del manifiesto del proyecto |
| `UI` | Anchos a probar, guías de diseño y dónde guardar capturas. | Sin requisitos extra |
| `probar la PR` | Cómo la prueba el dueño. | `gh pr checkout <PR>` |
| `merge` | Cómo se mergea después del OK. | Nunca mergees: lo hace el dueño |
| `checks a ignorar` | Checks de CI que fallan siempre por motivos ajenos. | Ninguno |
| `prohibido` | Comandos o rutas que el agente nunca corre o pushea. | Ninguno además de las reglas de la skill |
| `riesgo alto` | Áreas que nunca se resuelven en la sesión sin issue (dinero, permisos, on-chain…). | Dinero, permisos, seguridad y migraciones |

Ejemplo:

```markdown
## Perfil rstack

| Clave | Valor |
|---|---|
| dueño | `octocat` |
| labels | `agent:ready`, `agent:running`, `agent:question`, `agent:review`, `agent:failed` |
| complejidad | `complexity:low` (un módulo): Sonnet medium · `complexity:medium`: Sonnet high · `complexity:high`: Opus high |
| verificar | `npm run typecheck && npm run lint && npm test` · E2E: `npx playwright test` |
| probar la PR | `npm run try-pr -- <PR>` |
| merge | label `merge:ok` después del OK del dueño en el thread |
| prohibido | `npm run test:live` · pushear `.github/workflows/` |
```
