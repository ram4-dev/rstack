---
name: agentmail
description: Probá flujos que necesitan email o varias identidades (registro, verificación por código o magic link, reset de contraseña, invitar miembros, multi-tenant con N usuarios) con bandejas reales de AgentMail. Cubre crear inboxes, esperar el mail y leer el código desde la API. Usala siempre que un test pida un usuario nuevo, un segundo usuario, o un mail que llega.
---

# Usuarios de prueba con AgentMail

## Regla

Un flujo que manda o espera un email se prueba con una bandeja del agente, nunca con:

- **el mail del dueño como usuario de prueba** — le llenás la casilla de basura, y sus destinatarios cuentan para el ramp de su cuenta;
- **direcciones inventadas** (`test@acme.test`) — el código nunca llega y el test pasa por el motivo equivocado, o se cuelga esperando;
- **un temp-mail público** — no se puede automatizar con una API estable, y la bandeja expira antes de que vuelvas a mirar.

Si el escenario necesita N usuarios, creá N inboxes: **una bandeja por usuario de prueba**, con un nombre que diga qué es (`acme-invite-b-ob`), no `test1`, `test2`.

## Credencial

La key vive en `AGENTMAIL_API_KEY`. Los SDK la leen solos; para un comando suelto:

```sh
vault-env run --names AGENTMAIL_API_KEY -- <comando>
```

La bandeja del dueño es `ram4-dev@agentmail.to`. Nunca imprimas la key, y nunca la pongas en un `.env` commiteado, un issue, una PR ni un log.

Si falta la key, pedila. **No te registres de nuevo**: `POST /v0/agent/sign-up` con el mismo `human_email` rota la key de todas las máquinas, incluidas las que ya andaban.

## Crear una bandeja

```sh
curl -sS https://api.agentmail.to/v0/inboxes \
  -H "Authorization: Bearer $AGENTMAIL_API_KEY" -H 'Content-Type: application/json' \
  -d '{"username":"acme-invite-b-ob","display_name":"Beto prueba"}'
```

Devuelve `inbox_id` y `email`. `username` se puede omitir y se genera; si está tomado, la API responde 403 `resource_taken` con tres nombres libres en `fix`. `display_name` es texto plano: si le metés `Nombre <mail>`, la API lo rechaza con `validation_error` (`Display name contains invalid character(s): < @ >`).

El plan Free son 3 inboxes y 100 mails por día. Reusá la misma bandeja para el mismo escenario en vez de crear una nueva por corrida, y borrá las que ya no sirven (`DELETE /v0/inboxes/{inbox_id}`).

## Simular al usuario que dispara el flujo

```sh
curl -sS https://api.agentmail.to/v0/inboxes/$FROM_ID/messages/send \
  -H "Authorization: Bearer $AGENTMAIL_API_KEY" -H 'Content-Type: application/json' \
  -d '{"to":["acme-invite-b-ob@agentmail.to"],"subject":"hola","text":"cuerpo"}'
```

## Esperar el mail y sacar el código

`GET /v0/inboxes/{inbox_id}/messages` ordena por `timestamp` descendente y trae `preview`; el cuerpo completo (`text`, `html`, `extracted_text`) sale del thread o del mensaje. Filtrá por `from` o `subject`, quedate con el último y buscá el código con regex. Nunca imprimas el cuerpo entero: extraé el código y el link.

Un `message_id` es `<...@email.amazonses.com>`: **hay que URL-encodearlo** o el GET vuelve vacío. Más simple: pedí el thread (`GET /v0/inboxes/{inbox_id}/threads/{thread_id}`) y leé `.messages[].text`.

```sh
deadline=$((SECONDS+120))
while [ $SECONDS -lt $deadline ]; do
  tid=$(curl -sS "https://api.agentmail.to/v0/inboxes/$INBOX/threads?limit=5&subject=verif" \
    -H "Authorization: Bearer $AGENTMAIL_API_KEY" | jq -r '.threads[0].thread_id // empty')
  [ -n "$tid" ] && break
  sleep 3
done
code=$(curl -sS "https://api.agentmail.to/v0/inboxes/$INBOX/threads/$tid" \
  -H "Authorization: Bearer $AGENTMAIL_API_KEY" | jq -r '.messages[0].text // .messages[0].extracted_text' \
  | grep -oE '\b[0-9]{6}\b' | head -1)
```

Para algo que corre de verdad (no un test), el webhook `message.received` es mejor que el polling: no gasta requests y no se pierde el mail. Para un test, el polling con timeout alcanza.

## Límites y errores que vas a ver

- **403 `message_rejected`**: la cuenta no está verificada y está mandando a alguien que no es el humano dueño. Es límite de la cuenta, no un bug del flujo.
- **403 `missing_permission`**: crear inboxes, listas o pods pide la cuenta verificada.
- **429 en el primer minuto después de verificar**: la key todavía tiene los límites cacheados. Esperá y reintentá; no es tu límite real.
- **Ramp de destinatarios** en cuentas nuevas: 3 direcciones distintas la primera hora, 5 el primer día, 10 la primera semana. Si un test necesita más, es una bandeja de agentmail.to recibiendo, no un destinatario externo.

## Prohibido

- Pegar un código OTP en un issue, una PR, un commit o un log.
- Mandar mail a una persona real para probar.
- Usar estas bandejas para hablarle a terceros en nombre del dueño.
