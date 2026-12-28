# Quién hace qué

El único reparto de roles de rstack. Las skills y los agentes enlazan acá; si algo lo contradice, manda esta página. El reparto del diseño AEL está en [`diseno.md`](diseno.md#roles).

| | Captain | Worker | Verifier | Auditor de UI | Dueño |
|---|:---:|:---:|:---:|:---:|:---:|
| Elegir el issue, la máquina y el modelo | ✓ | | | | |
| Cambiar los labels de estado del issue | ✓ | | | | |
| Implementar y correr `verificar` | | ✓ | | | |
| Abrir la PR, en borrador, e informar su HEAD | | ✓ | | | |
| Decidir si la PR toca UI y lanzar el verifier y la auditoría de UI | ✓ | | | | |
| Auditar la UI de la PR y entregar hallazgos | | | | ✓ | |
| Dar el veredicto sobre ese HEAD | | | ✓ | | |
| Confirmar o bajar los hallazgos graves de UI | | | ✓ | | |
| Arreglar un `FAIL` o un CI en rojo | | ✓ | | | |
| Pasar la PR a lista | ✓ | | | | |
| Mergear, si el perfil define `merge` | ✓ | | | | |
| Mergear, si el perfil no lo define | | | | | ✓ |
| Contestar una pregunta del worker | ✓ | | | | |
| Decidir producto, dinero, datos, permisos y seguridad | | | | | ✓ |

- **El worker termina cuando informa.** Deja la PR en borrador y le dice al Captain el HEAD completo. No espera el veredicto: si hay algo que arreglar, el Captain lo retoma.
- **El verifier corre en su propia sesión**, sin la conversación del worker ni la del Captain, y en otra máquina si la config lo pide. No arregla nada.
- **El auditor de UI corre en su propia sesión**, en paralelo con el verifier y sobre el mismo HEAD, solo si la PR toca UI. No edita, no comenta la PR y no abre issues; sus hallazgos graves pasan por el verifier antes del veredicto final.
- **Un `PASS` vale para un solo HEAD.** Un commit nuevo pide otro.
- **Las preguntas suben de a un nivel.** El worker le pregunta al Captain, y el Captain al dueño si la decisión es suya. Donde una skill diga «preguntale al dueño», en un issue va por el Captain.
- **Sin Captain no hay flujo.** Si una persona te lanzó directo como worker, ella ocupa ese lugar: le informás el HEAD y ella sigue desde ahí.

## Qué lo hace cumplir

Los [hooks](../../README.md#lo-que-frenan-los-hooks) solo ayudan: son locales, de Claude Code, y no saben qué dijo un verifier o un auditor de UI en otra máquina. Que el `PASS` exista lo cuida el Captain. En Pi Roam lo puede exigir GitHub, con un [check obligatorio](../../docs/harness/pi-roam.md#el-veredicto-en-github). En otras plataformas todavía no está.
