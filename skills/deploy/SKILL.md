---
name: deploy
description: Publica una versión de rstack y la lleva a las VPS. Usala cuando Rama pida "deployá", "publicá esto", "que llegue a las máquinas", o después de un cambio que tenga que salir del repo.
---

# Publicar rstack

Un comando arma el release; el merge del PR lo publica.

```sh
node scripts/release.mjs            # sube un patch, crea release/vX.Y.Z y abre el PR
node scripts/release.mjs --merge    # además espera el check `test` y lo mergea: ahí el CI publica
```

`--minor` o `--major` cuando el cambio lo justifica (una skill nueva o un cambio de contrato es minor; romper una clave de `perfil.md` es major). `--dry-run` muestra qué haría.

## Cómo funciona

`main` no acepta pushes directos: todo entra por PR. El workflow `Release` corre **solo** cuando se mergea un PR cuya rama empieza con `release/`, y hace dos cosas: taggea el HEAD y mueve el canal `vps-live`.

Por eso un PR común no publica nada: publicar es una decisión explícita, y el PR de release es donde se sube la versión.

Si la versión de `plugin.json` ya está taggeada, el workflow falla con un mensaje claro en vez de publicar dos veces el mismo número.

## Qué hace cada pieza

| Pieza | Efecto |
|---|---|
| versión nueva en `plugin.json` | es lo único que hace que Claude Code vea la actualización del plugin |
| tag `vX.Y.Z` | la versión queda identificable, y una máquina puede congelarse ahí |
| canal `vps-live` | es lo que siguen las VPS; se mueve solo con una release |
| cron de cada VPS | baja el canal cada 15 minutos y aplica lo que cambió |

## Cómo confirmar que llegó

```sh
gh run list --workflow=release.yml --limit 1          # el release del merge
git ls-remote origin refs/heads/main refs/heads/vps-live   # tienen que ser el mismo sha
```

Y en una VPS, la próxima corrida del cron deja la versión y el canal en el log:

```sh
tail -5 ~/.aiglobal/sync.log
```

Una VPS sin `claude` no actualiza el plugin y no falla por eso; el resto del árbol sí llega.

## Lo que no se hace

- No pushear a `main`: el ruleset lo rechaza. Si un agente intenta hacerlo, el camino es una rama y un PR.
- No editar `vps/rulesync.jsonc` de una máquina: se baja del canal en cada corrida. Para congelar una máquina puntual, `RSTACK_CHANNEL=v1.4.0` en su cron.
- No taggear a mano ni mover `vps-live` con un push suelto: lo hace el workflow, con `--force-with-lease`.
- No mergear un PR que toca el enforcement (`hooks/`, `scripts/ael-*.mjs`, `scripts/architect-setup.mjs`, `scripts/architect.mjs`, `scripts/release.mjs`, `vps/sync.sh`, `.github/workflows/`), ni la release que lo publica: esos los mergea el dueño. Dejá el PR abierto con el CI en verde y explicá en dos líneas qué cambia el control.
