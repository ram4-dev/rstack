# RStack Factory

El núcleo de RStack Factory, en [Blood](https://github.com/anomalyco/blood). Está en construcción y no hay nada instalado: el diseño y el plan están en [#90](https://github.com/ram4-dev/rstack/issues/90). Por ahora hay solo el contrato: qué se dicen la factory, sus adaptadores y sus clientes. Se explica en [`protocol/README.md`](../protocol/README.md).

| Archivo | Qué hay |
|---|---|
| `protocol.blood` | Las formas de los mensajes |
| `wire.blood` | Leer y escribir una línea |
| `rules.blood` | Qué se acepta y de quién |
| `delivery_tests.blood` | El modelo de las entregas y la cancelación, con cortes y desorden |

## Correrlo

Hace falta Node 22, y Clang 16 o más nuevo. Anda en Linux x86-64 y arm64, y en macOS con Apple Silicon.

```sh
node factory/ci/blood.mjs instalar    # una vez, y cuando cambia la versión; usa la red
node factory/ci/blood.mjs verificar   # toda la batería, sin red
node factory/ci/blood.mjs formal      # solo la exploración de los modelos, sin red
```

El compilador queda en `~/.cache/rstack-blood`, o donde diga `RSTACK_BLOOD_DIR`. No cambia el Blood ni el `PATH` de la máquina.

## Dónde va cada test

| Qué | Dónde |
|---|---|
| Tests del núcleo | `factory/<módulo>_tests.blood` |
| Exploración de un modelo | Ahí mismo, con `@tag("formal")`. Usá `explore`, que falla si no recorre todos los estados. Con `try_explore`, comprobá el veredicto a mano |
| Adaptadores y contrato en TypeScript | `adapters/**/*.test.ts` o `protocol/**/*.test.ts`. Corren con `node --test`, sin instalar paquetes |
| El propio CI | `factory/ci/test/*.test.mjs` |

Sumale a cada modelo una versión rota a propósito, con `verify.breaks(…).assert_caught()`: así se sabe que la exploración encuentra el error.

## El CI

[`factory.yml`](../.github/workflows/factory.yml) corre la batería en Linux x86-64 y arm64 cuando una PR toca `factory/`, `adapters/`, `protocol/`, el perfil o el propio workflow. En las demás, el check `factory` pasa sin correrla. `test`, el obligatorio del repo, no depende de nada de esto.

Falla, entre otras cosas, si el SHA-256 del compilador no es el fijado, si una exploración no cierra o si alguna está salteada.

A `factory/v1` le faltan sus reglas de rama, que hoy no están: entrar solo por PR, con `test` y `factory` en verde, y sin force-push ni borrado.
Las pone el dueño.

## Cambiar la versión de Blood

Va en una PR sola, y el CI rechaza que traiga otra cosa. Solo puede tocar `factory/ci/blood.json`, `factory/package.lock` y lo que la versión nueva obligue a adaptar: los `.blood`, y `factory/ci/blood.mjs` con su test si cambió la salida del compilador.

1. Poné en `factory/ci/blood.json` la versión y los hashes del `SHA256SUMS.txt` de esa release. Comprobalos vos también, bajando los archivos.
2. Poné la misma versión en `toolchain`, en `factory/package.blood`.
3. Corré `node factory/ci/blood.mjs actualizar`: instala el compilador nuevo y rehace `package.lock`.
4. Adaptá el código, si hace falta, y corré `node factory/ci/blood.mjs verificar`.
5. Pegá en la PR la tabla de resultados de las dos arquitecturas. Está en el resumen de la corrida del CI.
