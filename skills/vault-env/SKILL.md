---
name: vault-env
description: Entrega secretos a un proyecto o a un proceso desde la Secret Vault sin que los valores pasen por el contexto del agente. Usala cuando un repo necesite un .env, un comando necesite una key, o haya que autenticar una llamada HTTP. También para decidir cuándo un secreto no se toca.
---

# Secretos con vault-env

El agente nunca lee ni imprime un valor. Descubre nombres, pide que el secreto se use o lo materializa en el destino, y listo. `vault-env` escribe el `.env` o inyecta el entorno en el proceso: el valor viaja de la Vault al destino, no al chat.

## Regla

Prohibido, siempre:

- `cat`, `less`, `head`, `grep`, `sed` o `diff` sobre un `.env`, un `.pem`, un `credentials.*` o cualquier archivo que un comando anterior haya provisionado.
- `printenv`, `env`, `echo $TOKEN`, `set`, o cualquier cosa que expanda el valor a stdout o a un log.
- `reveal_secret` y la master key. Son del dueño: una llamada con `?reveal=1` y la key equivocada devuelve 401.
- Pegar un valor en un mensaje, un issue, una PR, un commit o un test.
- `curl` a `/api/env.py`, `/api/env.sh` o `/api/env.json`: la respuesta trae los valores.

Verificá sin mirar: `grep -c '=' archivo` (cuántas claves), `cut -d= -f1 archivo` (nombres), `vault-env list` (nombres), `secret_echo` (`valueLength`). Si falta una clave, reportá su nombre; no busques el valor en otro lado.

## Dónde está

`vault-env` es una CLI que habla con la Secret Vault, un servidor HTTP en el puerto `8100` que vive en la LAN o la tailnet del dueño. La URL se resuelve en este orden:

1. `VAULT_URL` en el entorno;
2. la primera línea de `~/.config/vault-env/url`;
3. `http://127.0.0.1:8100`.

En una máquina nueva, verificá `command -v vault-env` (si no está en el `PATH`, probá `~/.local/bin/vault-env`) y que `vault-env list` responda con nombres. Si no responde, el problema es la URL o la red; no busques secretos en el disco. Si la CLI no está instalada, el MCP `secret_vault` y los endpoints HTTP hacen lo mismo.

La Vault no tiene autenticación propia: el host es la frontera de confianza. No publiques el puerto fuera de la LAN o la tailnet.

## 1. Descubrir

```sh
vault-env list
```

Solo nombres. Elegí los que el proyecto necesita; no uses `--all` para "ir a lo seguro". Los nombres son sensibles al casing: usá el que devuelve la lista.

## 2. Materializar un .env

```sh
vault-env to .env --names GH_TOKEN,OPENAI_API_KEY
vault-env to .env --append --prefix SUPABASE_        # merge por clave
vault-env to .env --names A,B --append
```

- `--names A,B`, `--prefix P` o `--all`: sin uno de los tres, el comando se niega (`no hay volcado accidental`).
- Escribe en `archivo.tmp` y renombra: nunca queda un `.env` a medio escribir. El archivo queda con permisos `600`.
- Sin `--append` **reemplaza** el archivo: las claves que no pediste desaparecen. Si el archivo ya existe, usá `--append`.
- La salida es `✓ N secretos → ruta (M claves totales, permisos 600)` más la lista de nombres. Eso es lo que va al informe; nada más.
- Un secreto con saltos de línea no se puede serializar a `.env` plano: el comando falla nombrándolo. Para ese caso, usá `run` o el uso opaco.

Después, el proyecto lo lee con lo que ya use (dotenv, `direnv`, Compose). No lo commitees: `git check-ignore .env` tiene que salir con la ruta.

## 3. Inyectar en un proceso

```sh
vault-env run --names OPENAI_API_KEY -- npm run dev
vault-env run --prefix SUPABASE_ -- ./scripts/migrate.sh
```

El valor existe solo mientras vive el proceso; no se crea archivo. `run` no redirige ni redacta la salida del hijo: si el comando imprime su entorno, el valor aparece en el log. Con un comando que no controlás, preferí `to` + `.env` o el uso opaco.

## 4. Usar el secreto sin recibirlo

Cuando el secreto se usa y no se copia, la Vault resuelve el valor y devuelve solo el resultado. Desde el MCP `secret_vault`, o HTTP directo:

| MCP | HTTP | Devuelve |
|---|---|---|
| `list_secrets` | `GET /api/secrets` | nombres y metadatos |
| `secret_echo {name}` | `POST /api/use/<name>` `{"action":"echo"}` | `valueLength`, nunca el valor |
| `secret_http {name, params}` | `POST /api/use/<name>` `{"action":"http","params":{…}}` | respuesta de la API, con el valor redactado como `***` |
| `secret_exec {name, params}` | `POST /api/use/<name>` `{"action":"exec","params":{…}}` | stdout y stderr del comando, redactados |

`secret_http`:

```json
{"name": "GH_TOKEN",
 "params": {"url": "https://api.github.com/user", "method": "GET",
            "headers": {"Accept": "application/vnd.github+json"},
            "inject": [{"header": "Authorization", "secret": "GH_TOKEN"}]}}
```

`inject` es una lista de `{header|query, secret}`. En `body` (string), el placeholder `{{NOMBRE}}` se reemplaza por el valor. La redacción también cubre respuestas de la API que reflejan el header.

`secret_exec`:

```json
{"name": "GH_TOKEN",
 "params": {"command": ["gh", "api", "user"], "secretEnv": "GH_TOKEN"}}
```

- `command` es string o array; el array evita el parseo por espacios.
- `secretEnv` nombra la variable que recibe el valor; por defecto la variable se llama `SECRET`.
- Corre **en el host de la Vault**, no en tu máquina: no ve tus archivos, tu cwd ni tus binarios. Para algo local, usá `vault-env run`.

En HTTP directo, el `:name` de la URL se valida (404 si no existe), pero el secreto que se inyecta es el de `inject[].secret` / `secretEnv`: usá el mismo nombre. Con `curl`, la URL sale de la misma resolución que la CLI.

## 5. Cuando falta una clave

1. `vault-env list` y confirmá el nombre exacto, mayúsculas incluidas.
2. Si no está, no la inventes ni busques el valor en otro repo: pedile al dueño que la cargue en la consola de la Vault con el nombre que el proyecto espera.
3. Si el dueño te pasa un valor nuevo en el chat, no lo pegues en un archivo ni en un commit: pedile que lo cargue él en la Vault. La master key y la consola son suyas.
4. Rotar o borrar una clave (`DELETE /api/secrets/<name>`) también lo hace el dueño.

## Errores

| Salida | Qué pasó | Qué hacer |
|---|---|---|
| `no pude conectarme al vault (<url>)` | Vault caída, tailnet/VPN abajo o URL mal | Revisá la URL configurada y la red; no busques el valor en disco |
| `vault respondió 404` | El nombre no existe, o falta uno de los pedidos | La respuesta trae `missing` con los nombres; listá y reportá esos |
| `vault respondió 401` | `?reveal=1` sin la master key correcta | No es tu camino: pedile al dueño |
| `indicá --names …` | Faltó el filtro | Elegí las claves |
| `tiene saltos de línea` | El secreto no es serializable a `.env` | `run`, `secret_exec` o `secret_http` |
| Permisos distintos de `600` | Otro proceso reescribió el archivo | Volvé a correr `vault-env to` |

## En un issue

Si el issue necesita credenciales, eso no es un bloqueo de producto: pedí la clave por nombre, materializala y seguí. No commitees el `.env` ni corras la verificación con el valor impreso en el log. Si el repo necesita una variable nueva, el issue documenta el nombre y el dueño la carga antes del merge.
