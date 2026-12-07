# issue-factory

Convierte issues de GitHub con `agent:ready` en threads de T3 Code en la máquina donde corre, para cada repo de su config. Cada thread resuelve su issue con la skill `rstack:issue-worker` en un worktree propio. Lo que cambia de un repo a otro (comandos, labels, merge) lo lee la skill de la sección `## Perfil rstack` del repo, como explica [`perfil.md`](../skills/issue-worker/perfil.md).

```text
issue con agent:ready + complexity:*  ──►  issue-factory run (cada minuto, en la VM)
  ──►  t3 thread start <repo> --worktree origin/<base>  ──►  rstack:issue-worker  ──►  PR + agent:review
```

## Instalar en una VM

Necesita Node 20 o más nuevo, git, `gh` con sesión iniciada, el CLI `t3` con su servicio y `claude` con sesión iniciada. En Linux usa un timer de systemd de usuario.

```sh
git clone https://github.com/ram4-dev/pstack && cd pstack
node rstack/factory/issue-factory.mjs install       # también instala o actualiza el plugin rstack
issue=~/.local/share/issue-factory/issue-factory.mjs
node $issue add plotcash/twitch-predict            # una vez por repo
DRY_RUN=1 node $issue run                          # muestra qué haría, sin tocar nada
systemctl --user enable --now issue-factory.timer  # arrancar; disable --now para pausar
journalctl --user -u issue-factory -f              # ver qué hace
```

Para actualizar, corré `install` de nuevo desde un checkout actualizado.

`add owner/name` hace todo lo que el repo necesita en la máquina:

- Lo clona en `~/projects/<name>` (`--path` o `FACTORY_PROJECTS` cambian la carpeta) y lo agrega como proyecto de T3.
- Crea los labels de complejidad y de estado.
- Activa el borrado automático de la rama al mergear la PR (`delete_branch_on_merge`).
- Avisa si el repo no tiene `## Perfil rstack`.
- Corre `.rstack/machine-setup.sh` del repo si existe, para lo que necesita una sola vez de la máquina: entradas de `/etc/hosts`, paquetes. Puede pedir sudo.

Opciones: `--owner` (por defecto, el usuario de `gh`), `--max` (`none` lo saca), `--base` (`main`), `--skill` (`rstack:issue-worker`). Volver a correr `add` actualiza la entrada.

## Config

`~/.config/issue-factory/config.json`, o la ruta de `FACTORY_CONFIG`:

```json
{
 "models": {"complexity:high": {"provider": "claudeAgent", "model": "claude-opus-5-5", "effort": "high"}},
 "repos": [
  {"repo": "plotcash/twitch-predict", "path": "/data/home/projects/twitch-predict", "owner": "ram4-dev"},
  {"repo": "ram4-dev/otro", "path": "/data/home/projects/otro", "owner": "ram4-dev", "skill": "issue-worker", "maxWorkers": 2}
 ]
}
```

| Clave | Qué define | Por defecto |
|---|---|---|
| `maxWorkers` (raíz) | Agentes a la vez en esta máquina, sumando todos los repos | sin límite |
| `models` | Label de complejidad → modelo del coordinador. Se puede pisar por repo | `complexity:low` Sonnet medium · `medium` Sonnet high · `high` Opus high |
| `repo`, `path`, `owner` | Repo, checkout local y única persona cuyos issues son pedidos | obligatorios |
| `maxWorkers` (repo) | Agentes a la vez en ese repo | el de la raíz |
| `base` | Rama de la que sale cada worktree | `main` |
| `skill` | Skill que resuelve el issue | `rstack:issue-worker` |

## Qué hace en cada pasada

1. **Retoma.** Si un thread con `agent:running` se cortó, le pide que siga desde sus artefactos, hasta 3 veces. Después pone `agent:failed`.
2. **Arranca.** Toma los issues con `agent:ready` y un solo label de complejidad, escritos por el `owner`, cuyos bloqueos nativos de GitHub (*blocked by*) estén cerrados como completados. La línea de texto `Depende de: #N` se sigue respetando para issues viejos, pero el dispatcher avisa en el log para pasarla a la relación nativa. Arranca los más viejos primero, sin pasar el límite del repo ni el de la máquina, si los hay.
3. **Limpia.** Cuando un issue se cierra, borra su worktree, salvo que tenga cambios sin commitear.

El estado queda en `~/.local/state/issue-factory/state.json`, por `owner/name#número`. El estado del dispatcher anterior, que guardaba solo el número, se pasa solo al único repo de la config.

## Límites

- **Una VM por repo.** Si dos máquinas atienden el mismo repo, pueden tomar el mismo issue a la vez. Con varias VMs, repartí los repos entre ellas.
- **El merge y el deploy son de cada repo.** El dispatcher no mergea. El label `merge:ok`, la merge queue y la release los arma cada repo, si los quiere, y los describe en su perfil.

`DRY_RUN=1` solo imprime. `issue-factory list` muestra los repos y los issues en curso.
