# Prototipo de viabilidad — hallazgos

Resultado del paso 1 del rollout del [design doc](../design-docs/index.md). Fecha: 2026-12-19.

## Qué se construyó

- `native/`: biblioteca nativa en Rust que expone por C ABI la API de embedding de Rune (`rune-embed`), fijada a la revisión `399feeb2` de su rama `dev`.
- `packages/crustace/`: capa TypeScript que carga esa biblioteca con `bun:ffi`. Ofrece `Window` y `Element`, acumula las mutaciones y las envía a código nativo en un solo lote.
- `examples/counter.ts`: un contador escrito solo en TypeScript.
- Nueve pruebas (`bun test`) que cubren layout, lotes, eventos, accesibilidad, eliminación y errores.

## Qué quedó demostrado

| Afirmación | Evidencia |
| --- | --- |
| Un árbol descrito desde TypeScript se resuelve en el motor nativo | Las pruebas leen la geometría que calcula Rune: raíz de 400×300, columna centrada, separación de 12 puntos |
| Las mutaciones cruzan la frontera en lote | Construir el contador completo produce una sola llamada nativa |
| Un evento nativo llega al handler de TypeScript y su actualización se aplica | Un clic inyectado en el motor ejecuta `onPress`, que cambia el texto; el motor vuelve a medirlo |
| El árbol de accesibilidad se genera sin trabajo adicional | El botón aparece con su rol y su etiqueta |
| El ciclo de vida es controlable | Eliminar un elemento elimina su subárbol y el uso posterior del handle lanza un error |
| Los errores nativos llegan como excepciones | Un color inválido rechaza el lote con el mensaje del motor |
| Funciona compilado con `bun compile` de Bun 1.5 | El ejemplo compilado se ejecuta y da el mismo resultado |

## Qué no se probó

- **No hay ventana ni píxeles.** El entorno donde se construyó no tiene pantalla ni GPU. Todo corre en el modo sin pantalla de Rune, que resuelve layout, texto, entrada y accesibilidad pero no dibuja. El render real queda sin verificar.
- **El motor no está enlazado dentro de Bun.** Se carga como biblioteca compartida, que es la mecánica de la opción B del design doc. Enlazarlo en el árbol de Bun exige compilar Bun desde su código fuente.
- **La coordinación de event loops sigue abierta.** Sin ventana no hay loop del sistema operativo que coordinar.
- **Imagen.** Uno de los cuatro primitivos previstos no existe en la API de embedding.

## Mediciones

Linux x64, 4 núcleos, sin GPU. Son órdenes de magnitud, no un benchmark.

| Medición | Valor |
| --- | --- |
| Biblioteca nativa (release, LTO, sin símbolos) | 21.3 MB |
| `bun compile --trim` de un hello world | 18.5 MB |
| `bun compile --trim` del contador | 46.5 MB |
| `bun compile` del contador, sin recorte | 70.4 MB |
| Cargar la biblioteca y resolver el primer frame | 3.8 ms |
| Construir 1000 filas (3001 nodos) y resolverlas | 35.7 ms |
| Actualizar un texto entre 3001 nodos, p50 / p95 | 2.1 ms / 2.9 ms |
| Memoria residente con 3001 nodos | 63 MB (Bun solo: 12 MB) |
| Ejecución completa del contador compilado | 13 ms |

## Hallazgos

### 1. Cargar una biblioteca compartida anula casi todo el recorte

Al compilar el contador con `--trim`, Bun avisa: *kept APIs your code doesn't call: the program loads a native addon or a shared library*. El binario pasa de 18.5 MB a 46.5 MB, y a eso se suman los 21.3 MB de la biblioteca. Una aplicación mínima distribuida así pesa unos 68 MB frente a los 18.5 MB de referencia.

Es la evidencia que faltaba para la opción C: mientras el motor viva fuera del runtime, `--trim` no puede razonar sobre él y conserva todo. Integrarlo es lo que permitiría recuperar ese recorte.

### 2. La API de embedding existe y tiene la forma correcta, pero es muy reciente

`rune-embed` ofrece lo que el design doc pedía verificar: nodos con identificador asignado por quien llama, parches incrementales atómicos, entradas de texto controladas, eventos y consulta de geometría, con codificación JSON. Sus entradas de changelog van del 9 al 17 de diciembre de 2026.

En la revisión fijada, **4 de sus 28 pruebas propias fallan**. La causa es que un subárbol memoizado queda registrado con su clave de memoización y las búsquedas por la clave documentada no lo encuentran. Afecta a clic, foco y consulta de rectángulos. El prototipo lo rodea probando ambas claves; está aislado en `runtime_keys` de `native/src/lib.rs`.

### 3. El conjunto de nodos no alcanza para el caso piloto

Los tipos de nodo son `box`, `row`, `col`, `spacer`, `text` y `text_input`. Faltan:

- imagen;
- una superficie de GPU o cualquier forma de contenido externo;
- eventos de puntero y de teclado a nivel de elemento (solo hay press, doble press, hover, foco, input y submit);
- capas y componentes superpuestos, que Rune sí tiene en su API de Rust pero no expone aquí.

Rune tiene estas capacidades internamente; lo que falta es exponerlas en el protocolo de embedding. Como el proyecto no acepta pull requests, cubrirlas exige mantener una capa propia sobre los crates de Rune o un fork.

### 4. El tamaño del motor está sin optimizar

Los 21.3 MB incluyen todo lo que Rune activa por defecto, aunque el prototipo solo usa el modo sin pantalla. No se exploró qué se puede desactivar.

## Respuesta a las preguntas del design doc

| Pregunta | Estado |
| --- | --- |
| ¿La API de embedding cubre creación, actualización, reordenamiento, eliminación, entradas controladas y geometría? | Sí en la interfaz. Creación, actualización, eliminación y geometría están probadas aquí; reordenamiento y entradas controladas no se ejercitaron |
| ¿El motor puede operar adjunto a una ventana del host sin tomar el event loop? | Sin responder: requiere pantalla |
| ¿Cuánto añade al binario? | 21.3 MB como biblioteca aparte sin optimizar, más unos 28 MB de recorte perdido |
| ¿Qué tan frecuentes son los cambios incompatibles? | Sin medir, pero la rama tenía pruebas propias rotas el día de la prueba |
| ¿Estado de accesibilidad e IME? | El árbol de accesibilidad se genera; los puentes por plataforma y el IME no se probaron |
| ¿`--trim` elimina el subsistema cuando no se usa? | Como biblioteca compartida ocurre lo contrario: usarla impide el recorte del resto |

## Siguiente paso

Repetir el contador con ventana real en una máquina con pantalla y GPU, usando `rune_embed::build_app` o `LayerHost`. Eso responde las dos preguntas que quedaron abiertas: quién es dueño del event loop y si el render funciona.

## Cómo reproducirlo

Requiere Rust (la versión la fija `native/rust-toolchain.toml`) y Bun.

```sh
bun install
bun run build:native
bun test
bun run example
```
