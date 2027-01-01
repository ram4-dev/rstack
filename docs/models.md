# Modelos y plataformas

Rstack selecciona el modelo para cada rol y delega la ejecución al cliente de agentes. Capy y Pi Roam reciben el ID que ofrece su proveedor. T3 Code selecciona un modelo por instancia desde su catálogo de agentes. Agent Notifications transporta mensajes y veredictos mediante MCP o CLI.

| Perfil | ID de origen | Implementación | Verifier y auditoría de UI | Architect |
| --- | --- | --- | --- | --- |
| `default` | Configuración histórica por rol | DeepSeek Flash histórico | Opus 5.5 | Opus 5.5 |
| `deepseek-flash` | DeepSeek V4.1 Flash 1214 en Capy, ID del host en Pi o T3 | Nivel del host | Nivel del host | Nivel del host |
| `deepseek-pro` | DeepSeek V4 Pro en Capy, ID del host en Pi o T3 | Nivel del host | Nivel del host | Nivel del host |
| `haiku` | `claude-haiku-5-5` | low | medium | medium |
| `sonnet` | `claude-sonnet-5-6` | medium | high | high |
| `opus` | `claude-opus-5-5` | high | high | high |
| `opus-5-6` | `claude-opus-5-6` | high | high | high |
| `fable` | `claude-fable-5-2` | high | xhigh | xhigh |
| `helium` | `gemini-helium` | low | medium | medium |
| `neon` | `gemini-4-neon` | xhigh | xhigh | xhigh |
| `carbon` | `gemini-4-carbon` | high | high | high |

En Claude, Haiku favorece latencia, Sonnet sirve para cambios acotados y Opus 5.6 es la opción general para programación compleja. Fable 5.2 se reserva para tareas abiertas y largas. Anthropic describe Fable y Mythos 5.2 como configuraciones del mismo modelo con salvaguardas distintas. Rstack selecciona Fable como un modelo de Claude. Los resultados de Opus frente a Fable dependen de la tarea y el esfuerzo. Consultá la [guía de modelos de Claude](https://platform.claude.com/docs/en/about-claude/models/choosing-a-model) y los [benchmarks de Opus 5.6](https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6).

En Gemini, Helium favorece velocidad, Neon combina capacidad y baja latencia en programación compleja y Carbon favorece la profundidad en problemas largos. Carbon admite `low`, `medium` y `high`. Neon también admite `xhigh`, y la API de Google ofrece `minimal` para Helium. El cliente anuncia los niveles que admite cada conexión. Consultá la [guía de modelos de Google](https://docs.cloud.google.com/gemini/platform/models/gemini/choosing-a-model).

## Selección

Copiá [el ejemplo](../config/models.example.json) a una ruta propia y exportá `RSTACK_MODELS_CONFIG` con la ruta absoluta. Los perfiles base vienen de [models.json](../config/models.json). El ejemplo combina Helium para implementar, Neon para revisar y Opus 5.6 para diseño. El perfil `opus` conserva el ID histórico de Opus 5.5. Para seleccionar un único perfil para todos los roles, usá `RSTACK_MODEL_PROFILE`. Para una sola invocación, pasá `--profile`, o `--model` para indicar el ID nativo y `--reasoning` para ajustar el esfuerzo. `--reasoning none` omite el nivel. Un ID nativo completo sin un esfuerzo explícito conserva el comportamiento del cliente.

```sh
node scripts/model.mjs --role verifier --harness t3-code --profile neon --catalog catalog.json
node scripts/model.mjs --role implementation --harness pi-roam --profile helium
node scripts/model.mjs --role architect --harness capy --profile opus
```

La salida entrega el ID y el nivel que usa esa plataforma. El rol `captain` acepta los mismos perfiles y usa el nivel de `architect` cuando el perfil no tiene uno propio. Su modelo de sesión también se puede elegir directamente en el cliente. `ui-auditor` hereda la configuración de `verifier` hasta que se le asigna una propia. Un modelo fuera del catálogo impide el lanzamiento y conserva la elección original.

### DeepSeek, Claude Opus y Gemini

| Modelo | Capy | Pi Roam | T3 Code |
| --- | --- | --- | --- |
| DeepSeek histórico | `custom/deepseek-v4-flash`, ID de la conexión histórica | Se conserva el ID histórico donde esa conexión lo ofrece | Requiere un ID publicado por una instancia habilitada |
| DeepSeek Flash 1214 y V4 Pro | Perfiles `deepseek-flash` y `deepseek-pro` con IDs públicos de Capy | Configurá el ID que publique el proveedor del host | Configurá un destino para una instancia que anuncie el ID exacto, o usá `--model` con ese ID |
| Opus 5.5 | Perfil `opus` | Perfil `opus` | Perfil `opus` en su conexión nativa, o elegí explícitamente la instancia Antigravity que anuncie Opus 5.5 |
| Opus 5.6 | Perfil `opus-5-6` | Perfil `opus-5-6` | Perfil `opus-5-6` en su conexión nativa |
| Gemini Helium, Neon y Carbon | Perfiles `helium`, `neon` y `carbon` | Los mismos perfiles con los IDs de Pi Roam | Los mismos perfiles contra el catálogo de Antigravity |

Para otra versión de DeepSeek, Opus o Gemini usá `--model` con el ID completo que publique el host, o definí un perfil externo con los IDs de cada plataforma. Los nombres de un modelo y sus opciones pueden variar entre conexiones. Para DeepSeek, el ID de una API, el ID de una conexión privada y el del catálogo público de Capy se comprueban por separado. [Catálogo de Capy](https://docs.capy.ai/models-and-pricing) · [API de DeepSeek](https://api-docs.deepseek.com/) · [Modelos de Pi](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/models.md)

Google recomienda migrar de Hydrogen a Helium. Para trabajo nuevo, elegí el perfil `helium`. Si todavía necesitás Hydrogen, usá su ID exacto solo donde el cliente lo anuncie. El selector conserva la elección explícita y no cambia de modelo al reanudar una sesión. [Guía de migración a Helium](https://docs.cloud.google.com/gemini/platform/models/guides/gemini-helium)

### Capy y Pi Roam

Capy usa los IDs de su [catálogo](https://docs.capy.ai/models-and-pricing) con los prefijos `anthropic/` y `google/`. Los perfiles Fable y Neon usan `high` en Capy. Pi Roam usa los mismos IDs con sus [proveedores existentes](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/models.md). Si tu conexión publica otro ID, ajustá `targets.capy` o `targets.pi-roam` del perfil. El despacho de issues usa esa configuración en ambas plataformas. En Capy, `architect-setup.mjs --profile <perfil>` también la usa al crear un Architect. En Pi Roam, [abrí al Architect con `start`](harness/pi-roam.md#diferencias). Un Architect existente conserva la sesión y su modelo. Un destino puede ser un ID o un objeto con `model_id`, `reasoning_modes` y `roles` cuando una plataforma ofrece otros niveles.

Para validar una selección contra los modelos del dispositivo o conexión, pasá `--catalog <archivo>` o `--catalog -` con los datos del selector de ese host en este formato:

```json
{
  "models": [
    {"id": "anthropic/claude-opus-5-5", "reasoning_modes": ["high"]},
    {"id": "deepseek/deepseek-v4.1-flash-1214"}
  ]
}
```

El ID debe aparecer una sola vez. Si se solicita un esfuerzo, la entrada necesita la lista real de esfuerzos admitidos. Sin catálogo, el resolver local devuelve el ID y nivel configurados y el host comprueba si puede ejecutarlos al abrir. Los clientes que ya llaman al selector pueden seguir usando esa resolución local.

Para registrar DeepSeek Flash en tu Pi y en T3, agregá a tu archivo `RSTACK_MODELS_CONFIG` los destinos que anuncian tus conexiones. Reemplazá ambos marcadores con los IDs exactos de esos catálogos:

```json
{
  "profiles": {
    "deepseek-flash": {
      "targets": {
        "pi-roam": "ID_DE_PI",
        "t3-code": "ID_DE_T3"
      }
    }
  }
}
```

La configuración del usuario conserva el destino integrado de Capy. Si tu conexión exige pasar un nivel, agregá `reasoning_modes` con sus opciones y seleccioná un esfuerzo mediante `--reasoning` o en `roles`. Para DeepSeek Pro se usa la misma forma con el perfil `deepseek-pro`.

### T3 Code

El [adaptador de T3 Code](harness/t3-code.md) traduce el perfil del rol al formato `modelSelection`. Valida el modelo y el nivel contra la instancia elegida, admite la selección nativa en una conversación y conserva las credenciales en el cliente.

Para Opus 5.5 en una instancia Antigravity que lo anuncie:

```sh
node scripts/model.mjs --harness t3-code --role verifier --profile opus \
  --catalog catalog.json --instance <id-de-instancia-antigravity>
```

La instancia explícita activa la ruta declarada para ese driver. Una selección sin instancia conserva la ruta predeterminada del perfil. El catálogo sigue determinando si ese ID y esfuerzo pueden usarse. Los niveles por rol del destino T3 son compartidos por sus rutas alternativas. Para cambiar el nivel solo en una ruta, usá `targets.t3-code.by_driver.<driver>.roles` en el perfil. Por ejemplo, `roles.verifier: high` en el destino alternativo de Antigravity conserva ese nivel aunque el destino general de T3 pida `xhigh`. Si el destino general fija además `roles.ui-auditor`, ajustá esa clave por separado en la ruta de Antigravity.

### Cursor y Claude Code

Cursor lee la configuración por rol de [setup-pstack](../skills/setup-pstack/SKILL.md). Confirmá los IDs exactos con la selección de modelos de tu sesión. Los perfiles de Claude y Gemini se pueden seleccionar para cualquier rol cuando el cliente anuncia ese modelo. Si aparecen estos IDs en tu sesión, una configuración que combina Claude y Gemini sería:

```text
feature, refactoring: gemini-4-neon-xhigh
swarm workers: gemini-helium-medium
arena runners: claude-fable-5-2-high, claude-opus-5-5-high-fast, gemini-4-neon-xhigh, gemini-helium-medium
```

El [adaptador de Claude Code](harness/claude-code.md) usa los modelos que admite su herramienta Agent. Una sesión de Gemini requiere un host que ejecute Gemini. El hook local de Claude Code solo registra los veredictos de sus subagentes nativos. Su modelo predeterminado es Opus. Los externos se verifican mediante el Captain y, si está configurado, el check de Pi Roam.

### Integraciones que reciben la selección del cliente

Codex y OpenCode reciben las skills y reglas vía [rulesync](../vps/README.md). Ejecutan el modelo de su sesión cuando siguen una skill. La lista de modelos, la autenticación y los parámetros de inferencia son responsabilidad de ese cliente. Rstack conserva el formato del encargo, la auditoría, el veredicto y los mensajes entre roles al cambiar de cliente. El sintetizador de voz de product-demo utiliza su propia API y su modelo de voz.
