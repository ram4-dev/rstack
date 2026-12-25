---
name: deploy
description: Publica una versión de rstack y la lleva a las VPS. Usala cuando Rama pida "deployá", "publicá esto", "que llegue a las máquinas", o después de un cambio que tenga que salir del repo.
---

# Publicar rstack

Publicar es automático. Al llegar un `feat` o un `fix` a `main`, el workflow `Release` espera 10 minutos para juntar los merges seguidos, comprueba que el CI de ese commit esté en verde y publica. Las reglas y los comandos para frenar están en [CONTRIBUTING](../../CONTRIBUTING.md#cómo-se-publica).

```sh
node scripts/release.mjs                          # qué saldría ahora; no cambia nada
gh run list --workflow=release.yml --limit 3      # cómo fue la última
```

## Qué versión sale

| Desde la última versión hay | Sale |
|---|---|
| un cambio incompatible (`feat!:` o `BREAKING CHANGE:`), como romper una clave de `perfil.md` | major, con confirmación |
| un `feat` | minor |
| un `fix` o un revert | patch |
| solo `docs`, `chore`, `test`… | nada; espera a la siguiente |

Si Rama quiere publicar ya algo que solo tiene `docs` o `chore`, se confirma el patch que sigue: `gh workflow run release.yml -f confirmar=vX.Y.Z`.

## Qué hace cada pieza

| Pieza | Efecto |
|---|---|
| commit de release | cuelga de `main` pero no entra en `main`: pone la versión en `plugin.json` y no dispara nada |
| tag `vX.Y.Z` | identifica la versión y lleva las notas; una máquina puede congelarse ahí |
| canal `vps-live` | es lo que siguen las VPS y el plugin de Claude Code; se mueve en el mismo push que el tag, así que salen los dos o ninguno |
| cron de cada VPS | baja el canal cada 15 minutos y aplica lo que cambió |

## Cómo confirmar que llegó

```sh
git ls-remote origin 'refs/tags/v*^{}' refs/heads/vps-live   # vps-live tiene que ser el sha del último tag
tail -5 ~/.aiglobal/sync.log                                 # en una VPS
```

Una VPS sin `claude` no actualiza el plugin y no falla por eso; el resto del árbol sí llega.

## Lo que no se hace

- No confirmar una versión ni volver a una anterior por tu cuenta (`confirmar`, `volver_a`): lo decide Rama. GitHub no lo distingue de un agente que usa su cuenta, así que esta regla la cumplís vos.
- No pushear a `main`: el ruleset lo rechaza. El camino es una rama y un PR.
- No editar `vps/rulesync.jsonc` de una máquina: se baja del canal en cada corrida. Para congelar una máquina puntual, `RSTACK_CHANNEL=v1.4.0` en su cron.
- No taggear a mano ni mover `vps-live` con un push suelto: lo hace el workflow.
- No mergear un PR que toca el enforcement (`hooks/`, `scripts/ael-*.mjs`, `scripts/architect-setup.mjs`, `scripts/architect.mjs`, `scripts/release.mjs`, `vps/sync.sh`, `.github/workflows/`): esos los mergea el dueño. Dejá el PR abierto con el CI en verde y explicá en dos líneas qué cambia el control.
