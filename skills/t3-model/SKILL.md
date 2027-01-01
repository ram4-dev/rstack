---
name: t3-model
description: Elegí y validá el modelo de un rol de rstack en T3 Code. Usá esta skill cuando el usuario pida Claude, Gemini, DeepSeek o cambiar el modelo de un hilo de trabajo en T3 Code.
---

# Selección de modelos en T3 Code

1. Identificá el hilo, el rol y el modelo que pidió el usuario. Si solo quiere ver la configuración, consultá `t3_thread_configure` sin `modelSelection`.
2. Consultá `orchestrator_capabilities` en el entorno de ese hilo. Buscá el ID del modelo y elegí la instancia que indicó el usuario. Si hay una única instancia disponible para ese ID, podés usarla. Si hay varias y la del hilo no ofrece el modelo solicitado, pedile al usuario que elija.
3. Pasá el JSON del catálogo a `node "$RSTACK_ROOT/scripts/model.mjs" --harness t3-code --role <rol> --profile <perfil> --catalog - --instance <instancia>` por entrada estándar. `$RSTACK_ROOT` es la raíz del checkout de rstack. Los roles válidos son `captain`, `implementation`, `verifier`, `ui-auditor` y `architect`. Los perfiles son `haiku`, `sonnet`, `opus`, `opus-5-6`, `fable`, `helium`, `neon`, `carbon`, `deepseek-flash` y `deepseek-pro`. DeepSeek necesita que declares el destino T3 de tu conexión. Opus 5.5 admite la ruta Antigravity si seleccionás explícitamente una instancia habilitada que ofrece el ID. Para verificar un turno de T3, guardá la instancia además del modelo y el esfuerzo. Para otro modelo, usá su ID exacto con `--model`. Si el catálogo rechaza un esfuerzo, reportá el error y las opciones válidas de esa instancia.
4. Si el usuario pidió aplicar el cambio, pasá la salida del selector como `modelSelection` a `t3_thread_configure`. Si pidió un hilo nuevo, pasá el mismo objeto a `t3_thread_launch`. Si pidió un turno de prueba, verificá el resultado después del turno mediante `t3_thread_read` y comprobá el modelo ejecutado. Conservá las opciones de seguridad y el entorno del hilo.
5. Entregá la selección aplicada y el resultado del turno que se haya ejecutado. La [guía](../../docs/harness/t3-code.md) tiene las rutas de los encargos para cada rol.
