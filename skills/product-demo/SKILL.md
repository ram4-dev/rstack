---
name: product-demo
description: Graba el video de demo de un producto a partir de la app real: captura la UI con Playwright, narra con una voz sintética, mezcla música, sincroniza los subtítulos y verifica el resultado. Usala cuando Rama pida una demo, un video para la landing, un launch o "que se vea cómo se usa".
---

# Demo de producto

Un video de 20 a 35 segundos que se ve como el producto, no como una presentación. La regla que ordena todo: **cada cuadro es la app**. Si aparece una diapositiva, un teléfono flotando sobre un degradé o un título grande que cubre el producto, está mal.

## Antes de tocar nada

Elegí el formato según cómo se usa el producto, no según el lienzo que te den:

- Producto que se usa en el teléfono (PWA, app mobile): **vertical**, 1080×1920. La landing se adapta al video, no al revés.
- Producto de escritorio: horizontal, 1600×900.

Aclaralo antes de grabar. Cambiar de formato después obliga a recapturar, remezclar y rearmar los subtítulos.

## 1. Datos de demo en un canal descartable

Nunca grabes contra producción. Levantá la app con un canal y claves de prueba, y sembrá los datos con la CLI real, así lo que se ve es lo que la app produce:

```sh
cd apps/web
AN_CHANNEL=<producto>/asks/demo-<n> AN_KEYS="$(cat /ruta/claves-env.json)" node_modules/.bin/next start -H 127.0.0.1 -p 3140
```

Cambiá el sufijo del canal en cada grabación: los mensajes viejos quedan y la lista aparece con duplicados. Sembrá cuatro o cinco items con variedad de agente, proyecto y prioridad, y un bloqueante arriba.

Secretos: la key de la voz se toma con `vault-env run --names <KEY> -- comando`. Nunca la imprimas ni la pegues en el chat.

## 2. Capturar la app y sus cajas

Playwright, viewport fijo, `deviceScaleFactor: 3` para que el zoom no se vea blando. Guardá **una captura por estado** (lista, detalle, opción elegida, enviado) y, en el mismo pase, volcá a un JSON el `getBoundingClientRect()` de lo que la cámara va a mirar: la tarjeta, el título, el gráfico, la opción, el botón, el aviso.

Ese JSON es la diferencia entre una cámara que apunta bien y una que adivina. Sin cajas, el zoom se centra mal y recorta justo lo que la voz nombra.

- Esperá `document.fonts.ready` y 600 ms antes de cada captura.
- Enmascarás datos del dueño con CSS (nombre de cuenta, avatar) en vez de usar datos falsos.
- Para el heroe no hace falta la captura del estado anterior si la app autoselecciona el primer item: comprobá con `shasum` que dos capturas no sean idénticas antes de planear una transición entre ellas.

## 3. Guion

Ocho segundos de gancho y el resto producto. Estructura que funcionó:

1. **Gancho**: el dolor, en una frase corta. Se lee en pantalla mientras se dice. Ejemplo: «Basta de estar todo el día en la compu.»
2. **Promesa**: qué cambia. «Tus agentes te avisan al celu cuando te necesitan.»
3. **Cuerpo**: una línea por escena, una idea por línea.
4. **Cierre**: la frase del producto y, si el launch lo pide, las condiciones (autohosteado, open source, gratis).

Reglas de escritura:

- **Nunca leas lo que está en pantalla.** Ni el comando de la terminal, ni el texto de la tarjeta, ni el toast. La voz dice qué decide la persona; la pantalla muestra cómo.
- Voseo y frases de menos de nueve palabras: la voz se entiende mejor y entra en la escena.
- Si una frase no entra sin acelerar la voz, acortala. No estires la escena.

## 4. Voz

ElevenLabs, modelo `eleven_v4`, con un tag de estilo al inicio del texto (`[softly]`, `[whispers]`) y `voice_settings` de estabilidad media. Generá **una línea por archivo** y nombralas por escena: `e3b1.mp3`.

```sh
vault-env run --names ELEVEN_LABS_API_KEY -- python scripts/tts.py "XrExE9yKIg1WjnnlVkGX" eleven_v4 '[softly]' "Todo cae en una sola bandeja."
```

Después de generar: recortá silencios, normalizá cada toma a -19 LUFS y **verificá con ASR** (`faster-whisper` large-v3, `language='es'`) que la transcripción coincida con el guion; WER ≤ 0,15. Si falla, regenerá esa línea con otra semilla. Turbo parte frases y da falsos negativos: usalo sólo para chequeos rápidos.

Si el tono no cierra pero el texto sí, el problema es el estilo: cambia el tag y la estabilidad antes de cambiar de voz.

## 5. Música

Sintetizá un colchón propio (pad + plucks, sin samples): no hay licencia que acreditar y se ajusta al largo exacto. Nivel del lecho entre -30 y -33 LUFS, y `sidechaincompress` contra la voz para que baje mientras habla. Medí por tramo con `loudnorm` en modo medición: la voz tiene que quedar entre -17 y -19 LUFS y los huecos no bajar de -30.

## 6. Una sola línea de tiempo

Calculá la duración de cada escena a partir de la voz (`duración + colchón`) y escribila en un `scenes.json`. El renderer, el mezclador y el VTT leen ese archivo. Si la línea de tiempo vive en tres lugares, se desincroniza en el primer ajuste.

Dentro de cada escena, la voz entra a los 0,45 s y cierra 0,6 s antes del corte.

## 7. Render

PIL a 2× y `ffmpeg` por pipe de `rawvideo`. Cámara con keyframes:

- Movimiento de 0,4 s con easing fuerte (cuártica o quíntica), después **quietud** en lo que la voz nombra. Los zooms lentos y constantes aburren; los saltos rápidos y quietos se leen.
- Zoom máximo 1,5× sobre una captura 3×: más que eso recorta el borde de la UI.
- Transiciones de pantalla: deslizamiento horizontal, como la app, no fundido a negro. Los cortes entre escenas, fundido corto de 6 a 7 cuadros.
- Toques: onda que crece y se desvanece en el punto exacto del control. En mobile no hay cursor; en escritorio, puntero.
- Intro y cierre comparten fondo y tipografía; el cierre arma el logo en capas y entra cada etiqueta cuando la voz la dice.

`-preset slow -crf 20 -pix_fmt yuv420p`. Un video de 30 s tiene que pesar 3 a 4 MB.

## 8. Mezcla y mux

Armá la narración sobre silencio con `adelay` por línea, después el lecho con ducking, y recién ahí muxéa contra el film.

- El silencio de base entra como primer `-i`, así que el índice de cada voz es `i + 1`. Un off-by-one acá desplaza todo el audio y suena a que no hay voz.
- Cerrá la duración con `apad=whole_dur` + `atrim` y `-t`. `-shortest` corta el video si el audio es más corto.

## 9. Verificá, mirando

Sin ver el resultado no hay demo. Antes de entregar:

1. **Continuidad**: diferencia media entre cuadros consecutivos sobre el film. Sin picos salvo los cortes buscados; si un salto pasa de 10 sobre 255, hay un corte que no querías.
2. **Voz sobre la mezcla final**: ASR por línea sobre el audio del MP4, no sobre las tomas sueltas. WER ≤ 0,15 en todas.
3. **Playback real**: Chromium y WebKit con Playwright. Chequeá `videoWidth`, `videoHeight`, `duration`, cantidad de cues y una cue activa en un tiempo dado.
4. **Landing**: el cuadro del reproductor tiene que tener el mismo aspecto que el video. Autoplay sólo funciona en silencio: `autoPlay muted loop playsInline` sin `controls`, subtítulos en `mode = 'showing'` por `useEffect` (el atributo `default` solo no alcanza) y un botón chico para activar el sonido.
5. **Imagen de portada**: un cuadro del video, no un mockup.
6. **Créditos**: archivo `demo-creditos.txt` con modelo, voz y licencia de la música.

Exportá también dos o tres cuadros en un PNG para que Rama vea el resultado sin abrir el video, y decile qué no pudiste juzgar sin sus ojos.

## Errores que ya nos costaron tiempo

| Síntoma | Causa |
|---|---|
| El audio arranca corrido o mudo | índice de `[i:a]` con el `anullsrc` de base adelante |
| El video se corta antes | `-shortest` con audio más corto: usá `apad` + `-t` |
| `Value -10 for parameter 'TP' out of range` | `loudnorm` no acepta TP menor a -9 |
| Un texto no aparece | `fontname` con espacios en `drawtext`: pasá `fontfile` |
| La voz suena sin intención | falta el tag de estilo y la estabilidad baja |
| El zoom recorta la UI | más de 1,5× sobre una captura 3× |
| Dos capturas "distintas" son iguales | la app autoselecciona el primer item |
| La narración repite la pantalla | el guion describe la UI en vez de la decisión |

## Entrega

Adjuntá el `demo.mp4`, la portada, un PNG con cuadros y los créditos. Contá en dos líneas qué cambió respecto de la versión anterior y qué queda a ojo del dueño (zoom, tamaño en la página, tono). Nada de commit ni deploy sin que lo pida.
