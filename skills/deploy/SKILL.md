---
name: deploy
description: Publica una versión de rstack y la lleva a las VPS. Usala después de cualquier cambio en skills, agentes, hooks, factory o vps/, o cuando Rama pida "deployá", "publicá esto" o "que llegue a las máquinas".
---

# Publicar rstack

Un solo comando. Lo que tarda es el CI, no la persona.

```sh
node scripts/release.mjs
```

Corrélo desde un checkout de `ram4-dev/rstack` con el árbol limpio y `main` al día. Hace todo: si la versión de `plugin.json` ya está usada, sube un patch y lo commitea; taggea el HEAD; pushea el tag; mueve el canal `vps-live`; y si esta máquina tiene `~/.aiglobal/sync.sh`, se sincroniza en el acto.

## Cuándo NO hace falta correrlo

El workflow `Release` corre el mismo script en cada push a `main`, así que un PR mergeado ya está publicado. Antes de correrlo, mirá si no lo hizo el CI:

```sh
gh run list --workflow=release.yml --limit 1
```

Si el último run es del merge que te importa y salió verde, no hay nada que hacer.

## Qué hace cada cosa

| Paso | Efecto |
|---|---|
| versión nueva en `plugin.json` | es lo único que hace que Claude Code vea la actualización del plugin |
| tag `vX.Y.Z` | la versión queda identificable y se puede congelar una máquina ahí |
| canal `vps-live` | es lo que siguen las VPS; se mueve solo con una release |
| sync local | si la máquina corre `~/.aiglobal/sync.sh`, actualiza en el momento |

`--minor` o `--major` cuando el cambio lo justifica (una skill nueva o un cambio de contrato es minor; romper una clave de `perfil.md` es major). `--dry-run` muestra qué haría.

## Cómo confirmar que llegó

```sh
# el canal tiene que apuntar al mismo commit que main
git ls-remote origin refs/heads/main refs/heads/vps-live

# en una VPS, la próxima corrida del cron deja el canal y la versión en el log
tail -5 ~/.aiglobal/sync.log
```

Una VPS sin `claude` no actualiza el plugin y no falla por eso; el resto del árbol sí llega.

## Lo que no se hace

- No editar `vps/rulesync.jsonc` de una máquina: se baja del canal en cada corrida. Para congelar una máquina puntual, se le pasa `RSTACK_CHANNEL=v1.4.0` al sync.
- No taggear a mano ni mover `vps-live` con `git push` suelto: el script lo hace con `--force-with-lease`, y un push a mano deja la versión sin subir y el canal sin release que lo respalde.
- No publicar con el árbol sucio: el script commitea la versión y se llevaría tus cambios sin commitear.
