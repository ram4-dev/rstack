# Usar rstack en T3 Code

T3 Code ejecuta el modelo a través de una instancia de proveedor ya conectada. El catálogo de esa instancia determina qué modelos y niveles están disponibles. Las credenciales y el transporte quedan a cargo de T3 Code y de la instancia que elegiste. Si Claude está deshabilitado o sin sesión, usá **Settings → Providers → Claude Code → Set up** en el mismo entorno. Opus 5.6 y Sonnet 5.6 requieren Claude Code 2.1.354 o posterior. [Configuración de Claude en T3 Code](https://t3.codes/docs/providers-claude) · [Versiones de Claude Code](https://code.claude.com/docs/en/model-config)

## Modelo por rol

La skill [t3-model](../../skills/t3-model/SKILL.md) guía este flujo dentro de una sesión de T3 Code.

1. Consultá `orchestrator_capabilities` en el entorno donde corre el hilo y obtené el objeto JSON con `providers`. Buscá el ID exacto en la [tabla de modelos](../models.md). Los perfiles Claude usan su conexión nativa de forma predeterminada. Para Opus 5.5 podés seleccionar explícitamente una instancia Antigravity que lo anuncie. Los perfiles Gemini usan Antigravity. Para DeepSeek, elegí el ID exacto en una instancia que lo anuncie o configurá el destino del perfil. La ruta histórica de Capy no se traslada a T3 por su nombre.
2. Pasá ese objeto al selector de rstack. Usá `--catalog -` para leerlo de la entrada estándar. Cuando varias instancias ofrecen el mismo modelo, indicá con `--instance` cuál usar. Los IDs de instancia corresponden a tu entorno.
3. Usá la salida como `modelSelection` de `t3_thread_configure` para el hilo de trabajo o elegí los mismos valores en el selector de T3 Code. Para un hilo nuevo solicitado por el usuario, `t3_thread_launch` acepta el mismo objeto. La selección incluye `instanceId`, `model` y el nivel en la opción publicada por esa instancia, si corresponde.

```sh
node scripts/model.mjs --harness t3-code --role verifier --profile neon \
  --catalog catalog.json --instance <id-de-instancia>
```

Claude publica su nivel como `effort`, y la conexión Gemini de T3 Code lo publica como `thought_level`. El selector aplica el nivel del perfil si figura entre los admitidos. Carbon se selecciona con `high` y su catálogo llega hasta ese nivel. Si la instancia ofrece otro nivel, elegilo con `--reasoning` o usá `--reasoning none` para conservar el valor predeterminado de T3 Code. Pasá `--model` para elegir otro ID anunciado. El hilo sigue usando su modelo actual hasta que se aplique una selección explícita.

## Encargo y resultado

La selección funciona con [Captain](../../skills/captain/SKILL.md), [Worker](../../skills/issue-worker/SKILL.md), [Verifier](../../agents/verifier.md), [Auditor de UI](../../agents/ui-auditor.md) y [Architect](../../agents/architect.md). En el encargo indicá el rol y el archivo correspondiente. Para revisión, abrí una sesión independiente sobre el HEAD indicado y conservá el formato de veredicto del rol. Las operaciones de Capy y Pi Roam siguen disponibles en sus respectivos adaptadores.

Comprobá el estado del turno y el modelo ejecutado en `t3_thread_read`. El ID ejecutado puede incluir la variante de esfuerzo que eligió el cliente. El informe se lee del turno completado. Si usás Agent Notifications, conservá el MCP o CLI configurado en tu entorno. El intercambio de mensajes y veredictos utiliza el mismo formato para todos los modelos.

## Operar el despacho

| Operación del Captain | En T3 Code |
| --- | --- |
| Abrir | `delegate_task` con el brief del rol. Pasá `instanceId` como `target.providerInstanceId`, el ID como `target.model` y las opciones como `target.options`. Usá un worktree propio cuando corresponda. Elegí el entorno entre los visibles con `t3_environment_links` y permitidos por el perfil de despacho. |
| Decir | `t3_thread_send`. Usá `steer` si el cambio debe entrar en un turno activo, o `queue` si puede esperar. Para retomar una sesión detenida, conservá su contexto y su selección. |
| Leer | `t3_thread_read` para el estado, el informe y el modelo ejecutado. |
| Contar | `t3_thread_list` muestra las sesiones visibles. Si no podés comprobar la ocupación de la máquina para el cupo del perfil, dejá ese despacho pendiente. |
| Cerrar | `task_cancel` para frenar una tarea delegada y `t3_thread_organize` con `archive` para archivar una sesión terminada. Antes de limpiar su worktree, aplicá las comprobaciones de cierre del perfil. |
| Despertar | T3 avisa al terminar una tarea delegada. El seguimiento de PR avisa sobre cambios en esa PR. Si el dueño pide programar un aviso, usá `schedule_task` donde esté disponible. Registrá por separado las señales de issues y cupos que el entorno no ofrece. |
| Preguntar | Usá el canal de preguntas del hilo. Si necesitás seguir trabajando mientras esperás la respuesta y Agent Notifications está configurado, usá `an ask` con la identidad del Captain. Pedí secretos por el canal seguro de T3. |
| Guardar | Conservá la ficha, las reglas y los resultados en las notas locales del Captain, fuera del historial de la sesión. |

Para el Architect, conservá el hilo del proyecto y la identidad de Agent Notifications que haya provisionado el dueño.

El Captain guarda la instancia, el ID, las opciones efectivas y el HEAD cuando corresponda. Un resultado que rechaza el proveedor no abre el siguiente paso. La revisión independiente conserva su formato y su vínculo al HEAD. El Captain verifica esa evidencia antes de aceptar el cambio.

## Límite de la conexión

El selector de rstack produce la solicitud de modelo de T3 Code. El proveedor traduce esa solicitud a su protocolo de inferencia y devuelve la respuesta al hilo. El proveedor Google de Pi usa `https://generativelanguage.googleapis.com/v1beta`. En esa API, `POST /models/{id}:generateContent` usa `x-goog-api-key`, recibe `contents` y `generationConfig.thinkingConfig.thinkingLevel`, y devuelve el texto en `candidates[].content.parts[].text`. El streaming usa `:streamGenerateContent` con el mismo formato de contenido. Los clientes mantienen los turnos y los resultados de herramientas. Claude Agent mantiene la autenticación configurada en T3 Code. En el acceso directo a Anthropic, `POST /v1/messages` usa la credencial y versión de la API, recibe `model`, `messages`, `max_tokens` y `output_config.effort` para los modelos compatibles. Con `stream: true` entrega eventos SSE de bloques de contenido hasta `message_stop`. Capy envía `modelId` y `reasoningMode` en su API de threads. Pi usa la conexión configurada en el host. Consultá las guías de [Google](https://docs.cloud.google.com/gemini/platform/models/start/get-started-with-gemini-4), [Capy](https://docs.capy.ai/api-reference/threads/create-thread) [Claude](https://platform.claude.com/docs/en/claude_api_primer) y [Pi](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/models.md).
