# Contribuir a rstack

Podés abrir un issue o mandar una PR. Antes, mirá en el [README](README.md) cómo es el flujo y dónde está cada cosa.

## Abrir un issue

Buscá primero si [ya existe](https://github.com/ram4-dev/rstack/issues?q=is%3Aissue).

- **Un error:** qué corriste, qué esperabas y qué pasó, con la salida completa. Sumá la versión de rstack, la herramienta (Claude Code, Codex, OpenCode, Capy o Pi Roam) y el sistema operativo.
- **Una propuesta:** qué problema tenés hoy y un ejemplo concreto. La solución puede venir después.

Sacá claves, IPs y nombres de máquinas de lo que pegues: el repo es público.

**Si encontraste una vulnerabilidad, no abras un issue.** Mandá un [reporte privado](https://github.com/ram4-dev/rstack/security/advisories/new): no queda público.

## Antes de escribir código

Un arreglo chico puede ir directo en una PR. Para una skill nueva, un cambio en los roles o en las claves del [perfil](skills/issue-worker/perfil.md), abrí antes un issue: cambia cómo trabajan todos los repos que usan rstack.

| Vas a tocar | Tené en cuenta |
|---|---|
| Texto adaptado de pstack | Se edita acá: es un fork congelado y no se sincroniza. Qué viene de pstack está en [`NOTICE.md`](NOTICE.md). Conservá la atribución. |
| Quién hace cada paso | Va solo en [`roles.md`](skills/issue-worker/roles.md). El resto enlaza ahí. |
| Una skill nueva | Va en `skills/<nombre>/SKILL.md`, con `name` igual al directorio y `description`. Si también la usan Codex y OpenCode en las VPS, agregala a [`vps/rulesync.jsonc`](vps/rulesync.jsonc). |
| Un hook o un script | Sumá un test que falle sin tu cambio, en `hooks/test/` o `scripts/test/`. |

## Validar

Con Node 22, el del CI, desde la raíz del repo:

```sh
node scripts/check-docs.mjs
npm install --no-save fast-check@4.5.3   # lo piden los tests de las skills
node --disable-warning=ExperimentalWarning --test skills/*/scripts/test/*.test.ts
node --test hooks/test/*.test.mjs scripts/test/*.test.mjs
```

Si tenés Claude Code, corré también `claude plugin validate .`, que no está en el CI.

`check-docs` revisa las skills, los links relativos y la config de las VPS. También rechaza capturas y carpetas de planes: si tu PR necesita una imagen, subila a la descripción.

## Abrir la PR

1. Trabajá en una rama de tu fork.
2. Hacé un solo cambio por PR y actualizá la documentación que deje vieja.
3. Usá un título como los del historial: `fix(ael): …`, `feat(skills): …`, `docs(readme): …`. Del título sale la versión. Si rompe algo que otros usan, poné `!`: `feat(perfil)!: …`.
4. En la descripción, contá por qué hace falta el cambio y cómo lo probaste. Si resuelve un issue, sumá `Closes #N`.
5. No subas la versión de `plugin.json`: en `main` dice siempre `0.0.0-dev`, y la real la pone la release.

Si es tu primera contribución, el CI puede quedar esperando a que el dueño lo apruebe.

## Quién mergea

Las PRs de afuera las revisa y mergea el dueño, [@ram4-dev](https://github.com/ram4-dev). También mergea él, y nunca un agente, todo lo que toca el enforcement: `hooks/`, `scripts/ael-*.mjs`, `scripts/architect-setup.mjs`, `scripts/architect.mjs`, `scripts/release.mjs`, `vps/sync.sh` y `.github/workflows/`. Esos archivos hacen cumplir el flujo y llegan a todas las VPS.

GitHub no deja mergear hasta que el check `test` del CI esté en verde.

## Cómo se publica

Al mergear a `main`, el workflow [`Release`](.github/workflows/release.yml) publica solo:

- **`feat` y `fix`** salen a los 10 minutos, junto con lo que se haya mergeado mientras tanto. Lo demás (`docs`, `chore`, `test`…) sale con la siguiente.
- **Esperan la confirmación del dueño** los cambios incompatibles y los del enforcement. La corrida queda en rojo y dice qué comando la confirma. Mientras tanto no sale nada más.
- **Si algo falla**, la corrida queda en rojo y no se publica nada. Se reintenta con *Re-run jobs*, o sola con el próximo merge.

Para frenar, solo el dueño:

```sh
gh workflow disable release.yml                    # apaga lo automático; con enable vuelve
gh workflow run release.yml -f volver_a=v1.8.0     # las VPS vuelven a esa versión, y nada sale hasta confirmar
gh workflow run release.yml -f confirmar=v1.9.1    # publica la versión que estaba esperando
```

Con el workflow apagado tampoco se puede volver atrás: si hacen falta las dos cosas, primero `volver_a`.

## Licencia

rstack usa la [licencia MIT](LICENSE), y lo que contribuyas se publica con ella.
