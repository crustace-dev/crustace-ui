# Crustace UI — Design Doc

* Author: @urielcuriel
* Status: Draft
* Date: 2026-12-18
* Ticket / Epic: TBD
* Reviewers: TBD

---

## 1. Context & Goals

### Background

Bun ha evolucionado de un runtime de JavaScript y TypeScript a una plataforma integrada de desarrollo: compilación, gestión de dependencias, pruebas y distribución de aplicaciones.

Dos cambios recientes hacen viable plantear interfaces gráficas nativas dentro del runtime:

* **Bun 1.4 reescribió el runtime en Rust.** Un motor gráfico escrito en Rust puede enlazarse como una dependencia más, sin una capa de interoperabilidad entre lenguajes.
* **Bun 1.5 introdujo `bun compile`, un compilador AOT para TypeScript.** El ejecutable resultante sigue incluyendo una copia del runtime, pero sin el CLI ni el JIT, y `--trim` elimina las APIs que el programa no usa. Según el anuncio, un hello world pasa de 160.5 MB a 19.4 MB, con arranque y consumo de memoria menores que con JIT.

El desarrollo de aplicaciones de escritorio con JavaScript y TypeScript sigue dependiendo de soluciones que usan tecnologías web como capa de presentación (Electron, Tauri, Electrobun).

### Problem Statement

Bun no ofrece una forma integrada de construir aplicaciones con interfaz gráfica nativa. Las alternativas existentes obligan a incluir un motor de navegador o una WebView, con el costo que eso implica en consumo de recursos, tamaño de distribución y complejidad arquitectónica.

La pieza que falta es el **render**: un subsistema que reciba una descripción de interfaz desde TypeScript y la dibuje directamente con la GPU, resolviendo layout, texto, entrada y accesibilidad sin pasar por HTML, CSS ni DOM.

### Premisa del producto

Las aplicaciones construidas con Crustace UI son **100% TypeScript y no usan WebView**:

* El autor de la aplicación escribe solo TypeScript: lógica, estado e interfaz. No hay lenguaje de marcado propio ni código nativo que el autor deba escribir.
* La aplicación conserva el runtime de Bun recortado, por lo que puede usar el ecosistema npm y las APIs de Bun y Node.
* El binario distribuido no contiene navegador, WebView ni motor de renderizado web.

### Goals

* Crear y ejecutar aplicaciones gráficas directamente desde Bun, compiladas con `bun compile`.
* Renderizado nativo acelerado por GPU, independiente de Chromium, WebViews y motores de navegador.
* Que el subsistema gráfico no tenga costo para aplicaciones que no lo usan.
* Permitir que frameworks declarativos existentes (React, Solid u otros) funcionen como capa de autoría mediante un renderizador propio.

### Success Metrics

Las métricas se miden contra una aplicación equivalente en Tauri y en Electron. Los umbrales se fijarán con los datos del prototipo (ver sección 6); hasta entonces solo están definidas las magnitudes y sus líneas base.

| Métrica | Línea base de referencia |
| --- | --- |
| Tamaño añadido al binario por el subsistema gráfico | 19.4 MB de un hello world con `bun compile --trim` |
| Tamaño de un binario que no usa capacidades gráficas | Sin cambio respecto a Bun sin el subsistema |
| Tiempo desde el arranque hasta el primer frame | Aplicación equivalente en Tauri y Electron |
| Memoria en reposo con una ventana | Aplicación equivalente en Tauri y Electron |
| Latencia de entrada a frame (p95) | Presupuesto de frame de la pantalla |
| Frames omitidos durante animación y scroll | Aplicación equivalente en Tauri y Electron |
| Regresiones en la suite existente de Bun | Ninguna |

---

## 2. Scope

### In Scope

* Integración de capacidades gráficas como parte del runtime de Bun.
* Creación y administración de ventanas.
* Renderizado acelerado por hardware.
* Árbol de elementos visuales, composición y layout.
* Texto: shaping, edición e IME.
* Procesamiento de eventos e interacción con el usuario.
* Integración con el ciclo de eventos del runtime.
* Administración del ciclo de vida de recursos gráficos.
* Interfaces públicas en TypeScript.
* Un conjunto mínimo de primitivos visuales (contenedor, texto, imagen, elemento presionable, entrada de texto, scroll), suficiente para que un framework construya componentes encima.
* Un elemento de superficie de GPU: una región del árbol cuyo contenido dibuja la aplicación desde TypeScript mediante una interfaz WebGPU. Cubre video, vistas previas y lienzos, y permite que un renderizador existente que soporte WebGPU dibuje dentro de una interfaz nativa.
* Los mecanismos que necesitan los componentes superpuestos (menús, diálogos, popovers): capas, foco, captura de entrada y roles de accesibilidad.
* Punto de extensión para renderizadores de frameworks declarativos.
* Accesibilidad e integración con el sistema operativo: bandeja, diálogos de archivo y de mensaje, apertura de enlaces externos, consulta de pantallas y control del marco de la ventana.
* Compatibilidad con `bun compile` y `--trim`.
* Infraestructura para pruebas de interfaces gráficas, incluida la ejecución sin pantalla.

### Out of Scope

* Implementación de un navegador web.
* Compatibilidad con HTML, CSS y DOM.
* Soporte de WebView como mecanismo de presentación.
* Un lenguaje de marcado o DSL propio para definir interfaces.
* Reimplementación de APIs específicas de Electron.
* Desarrollo de un framework frontend propietario.
* Una biblioteca completa de componentes visuales, más allá de los primitivos mínimos.
* Desarrollo de un motor gráfico desde cero.
* Un motor de escenas, animación o efectos para el contenido de la aplicación. El subsistema ofrece la superficie de GPU; lo que se dibuja en ella es responsabilidad de la aplicación o de una biblioteca aparte.

### Assumptions & Dependencies

* El motor gráfico es un proyecto existente escrito en Rust. El **candidato principal es Rune** (Anomaly, licencia MIT), con Masonry (Linebender) como alternativa de respaldo. La evaluación está en la sección 4.
* La elección de Rune se apoya en lo que declara su documentación y no en una revisión de su código. Los puntos por verificar están listados en la sección 7.
* La integración se hace dentro del árbol de Bun: el anuncio de Bun 1.5 no describe una API pública en Rust ni un mecanismo de extensión nativo.
* Se depende de `bun compile` para la distribución y de `--trim` para excluir el subsistema cuando no se usa.
* El diseño no impone un framework declarativo específico.

---

## 3. Proposed Design

### High-Level Summary

Incorporar en Bun un subsistema gráfico nativo que mantenga un árbol retenido de elementos visuales. El código TypeScript de la aplicación no dibuja: describe la interfaz, y una capa de integración traduce los cambios en parches que se aplican al árbol nativo en lote. El motor gráfico resuelve layout, texto, animaciones, accesibilidad y renderizado.

El subsistema se integra con las capacidades existentes del runtime sin sustituirlas, y queda fuera del binario cuando la aplicación no lo importa.

### Architecture & Diagrams

La arquitectura se divide en cinco capas:

* **Application Layer.** Lógica de negocio, estado e interfaz, escritos en TypeScript. Puede usar un framework declarativo.
* **Public Interface Layer.** Interfaces TypeScript para ventanas, elementos, eventos y recursos, y el contrato que implementa el renderizador de un framework.
* **Runtime Integration Layer.** Coordina el runtime con el subsistema gráfico: acumula mutaciones, las entrega en lote, despacha eventos hacia JavaScript y administra el ciclo de vida de los recursos.
* **Native Graphics Subsystem.** El motor gráfico: árbol retenido, layout, texto, animaciones, accesibilidad y renderizado.
* **Platform Integration Layer.** Sistemas de ventanas, dispositivos de entrada, superficies gráficas y servicios del sistema operativo.

```mermaid
flowchart TB
    subgraph TS["TypeScript (aplicación)"]
        APP["Application Layer<br/>estado, lógica, interfaz"]
        API["Public Interface Layer<br/>ventanas, elementos, eventos"]
    end
    subgraph BUN["Runtime de Bun (Rust)"]
        RIL["Runtime Integration Layer<br/>lote de parches, despacho de eventos,<br/>ciclo de vida de recursos"]
        NGS["Native Graphics Subsystem<br/>árbol retenido, layout, texto,<br/>animación, accesibilidad, render"]
    end
    PLAT["Platform Integration Layer<br/>ventanas, entrada, GPU, servicios del SO"]

    APP --> API
    API -- "mutaciones" --> RIL
    RIL -- "parches por frame" --> NGS
    NGS --> PLAT
    PLAT -- "eventos del SO" --> NGS
    NGS -- "eventos de interfaz" --> RIL
    RIL -- "callbacks" --> API
```

Invariantes de la arquitectura:

* **El árbol retenido vive en el lado nativo.** JavaScript mantiene identificadores de elementos, no los elementos.
* **Las mutaciones cruzan la frontera en lote.** Los cambios producidos durante un turno del event loop se entregan juntos, como máximo una vez por frame. No hay una llamada nativa por propiedad.
* **Animar no requiere ejecutar JavaScript por frame.** La aplicación declara estados objetivo y el motor interpola.
* **El subsistema no es dueño del proceso.** El motor se adjunta a una ventana o superficie que le entrega la capa de integración; el event loop de Bun sigue siendo el coordinador.
* **Ningún código gráfico se inicializa sin uso explícito.** Importar el módulo gráfico es el único disparador.

### Data Model / Schema Changes

No se requieren modificaciones a esquemas de almacenamiento persistente.

El modelo interno representa:

* Aplicaciones y ventanas.
* Elementos visuales, su identidad estable y sus relaciones jerárquicas.
* Propiedades visuales y estados de interacción.
* Recursos gráficos (imágenes, fuentes, superficies) y sus ciclos de vida.
* Eventos de entrada y notificaciones del sistema.
* Parches pendientes de aplicar.

La representación interna permanece desacoplada de los frameworks que use la aplicación.

### APIs / Interfaces

Las interfaces públicas cubren:

* Administrar aplicaciones y ventanas.
* Crear, modificar y eliminar elementos visuales.
* Definir propiedades y relaciones entre elementos.
* Recibir y procesar eventos.
* Controlar entradas de texto desde el estado de la aplicación.
* Consultar la geometría resultante del layout.
* Administrar recursos gráficos.
* Consultar capacidades del entorno.
* Ejecutar la interfaz sin pantalla para pruebas: capturar una imagen, volcar el árbol de elementos e inyectar entrada.

Hay dos niveles de interfaz:

1. **Interfaz de elementos**, imperativa y de bajo nivel. Es el contrato que consumen los renderizadores de frameworks.
2. **Renderizadores de frameworks**, construidos sobre la anterior. Viven fuera del runtime.

El diseño mantiene consistencia con las convenciones de Bun y no impone un paradigma de desarrollo de interfaces.

### Edge Cases & Failure Modes

* Inicialización en entornos sin capacidades gráficas (servidores, CI, contenedores).
* Incompatibilidad o ausencia de controladores gráficos; necesidad de un camino de render por software.
* Pérdida del dispositivo de renderizado.
* Cierre inesperado de ventanas.
* Liberación prematura o duplicada de recursos, y elementos referenciados desde JavaScript después de ser destruidos.
* Bloqueo del hilo de JavaScript por trabajo intensivo mientras la interfaz debe seguir respondiendo.
* Saturación por un volumen alto de mutaciones.
* Cambios de resolución, escalado y configuración de pantallas.
* Diferencias de comportamiento entre plataformas.
* Errores durante la inicialización o finalización del subsistema.
* Uso de una API gráfica eliminada por `--trim`.

Los errores se propagan de forma controlada, como excepciones de JavaScript cuando tienen origen en una llamada de la aplicación, sin comprometer la estabilidad del runtime.

---

## 4. Alternatives Considered

### Enfoque de arquitectura

**Option A — WebView-based Architecture.** Usar la WebView del sistema operativo como capa de presentación. Reutiliza tecnologías web y frameworks existentes, pero mantiene la dependencia de un motor de navegador. Contradice la premisa del producto.

**Option B — External Native Bindings.** Exponer un motor gráfico mediante bibliotecas externas, FFI o Node-API. Reduce la complejidad inicial y evoluciona independientemente de Bun. A cambio, el subsistema queda fuera del alcance de `--trim`, y se limita el control sobre el ciclo de vida, la administración de recursos y la distribución.

**Option C — Native Runtime Integration.** Integrar el subsistema gráfico dentro de Bun. Da control sobre el ciclo de vida de las aplicaciones, el procesamiento de eventos, la memoria y la distribución, y permite que `--trim` lo excluya cuando no se usa. Introduce mayor complejidad de implementación y mantenimiento.

**Option D — Compilar TypeScript sin runtime.** Compilar la aplicación a código nativo y enlazarla con un motor de interfaz propio, sin incluir un runtime de JavaScript. Es el enfoque de Native SDK (Vercel Labs): interfaz en un lenguaje de marcado propio, lógica en TypeScript compilada por adelantado, y un motor en Zig que es dueño de la ventana y del event loop.

| | Option C (este diseño) | Option D (Native SDK) |
| --- | --- | --- |
| Runtime en el binario | Bun recortado con `--trim` | Ninguno |
| Ecosistema npm y APIs de Node | Disponibles | No disponibles, según su documentación |
| Definición de interfaz | TypeScript, con cualquier framework declarativo | Lenguaje de marcado propio |
| Tamaño base | Mayor | Menor |

Native SDK se toma como **referencia de diseño**, no como dependencia: valida que TypeScript compilado por adelantado más render nativo es una combinación viable, y marca el punto de comparación en tamaño y arranque. La diferencia deliberada de este diseño es conservar el runtime para no renunciar al ecosistema.

**Selected approach: Option C — Native Runtime Integration.**

### Motor gráfico

| Motor | A favor | En contra |
| --- | --- | --- |
| **Rune** (Anomaly) | API de embedding para que un runtime externo maneje un árbol retenido mediante parches; se adjunta a una ventana provista por el host; edición de texto, IME y accesibilidad propios; modo sin pantalla; modular; MIT; en producción en OpenCode Desktop | Pre-release; no acepta pull requests; un único consumidor de referencia |
| **Masonry** (Linebender) | Árbol retenido de widgets pensado para una capa reactiva externa; componentes compartidos con el ecosistema Rust | API inestable; entrada de texto e IME menos maduros |
| **GPUI** (Zed) | Probado en un producto grande | Es dueño del loop de aplicación; API pensada para escribirse en Rust |
| **Slint** | Maduro, con accesibilidad | Lenguaje y modelo propios; licencia por revisar |
| **Blitz** (Dioxus) | Modelo de estilos conocido | Implementa HTML y CSS, fuera del alcance de este diseño |
| **Skia** | El más maduro en render y texto | C++, a contracorriente de la dirección de Bun; solo cubre el rasterizado |

**Candidato principal: Rune.** Es el único de los evaluados que declara una interfaz diseñada para el caso de uso de este documento: un runtime externo que posee el estado y maneja el árbol con parches incrementales. **Respaldo: Masonry**, si la API de embedding de Rune resulta insuficiente o demasiado inestable.

La capa de integración se diseña contra un contrato propio (árbol, parches, eventos, geometría) y no contra los tipos de Rune, de modo que sustituir el motor no cambie las interfaces públicas.

---

## 5. Security, Privacy & Ops

### Security & Auth

El subsistema preserva las garantías de seguridad del runtime y no introduce accesos implícitos a recursos del sistema operativo.

Se consideran:

* Seguridad de memoria en la frontera entre JavaScript y código nativo.
* Validación de parches, identificadores de elementos y recursos gráficos.
* Administración segura de referencias y callbacks.
* Permisos asociados a capacidades del sistema operativo (portapapeles, arrastrar y soltar, accesibilidad).
* Seguridad de las dependencias gráficas, incluida la superficie que añade el motor.
* Tratamiento de eventos de entrada y datos sensibles del usuario.

No se contempla un mecanismo de autenticación propio.

### Observability

Mecanismos de diagnóstico para rendimiento, estabilidad e integración:

* Tiempo de inicialización y tiempo hasta el primer frame.
* Tiempo de procesamiento y renderizado por frame.
* Latencia de eventos.
* Frames omitidos.
* Tamaño y frecuencia de los lotes de parches.
* Consumo de memoria, CPU y GPU.
* Cantidad de elementos y recursos gráficos activos.
* Errores de inicialización y renderizado.

La instrumentación se integra, cuando sea posible, con las capacidades de diagnóstico de Bun.

### Cost Impact

No se contempla infraestructura remota obligatoria.

Los costos principales son:

* Incremento del tamaño de los binarios que usan el subsistema.
* Complejidad del proceso de compilación de Bun.
* Infraestructura de pruebas multiplataforma con GPU.
* Seguimiento de un motor en pre-release: fijar una revisión y absorber cambios incompatibles.
* Compatibilidad con sistemas operativos y controladores.
* Seguimiento de cambios en el runtime de Bun mientras el trabajo viva fuera de upstream.

### Riesgos

| Riesgo | Mitigación |
| --- | --- |
| Rune está en pre-release y su API puede cambiar | Fijar una revisión; aislar el motor detrás del contrato propio de la capa de integración |
| Rune no acepta contribuciones externas | Mantener Masonry como respaldo evaluado; limitar la dependencia a la API de embedding |
| La API de embedding no cubre lo que necesita un renderizador de framework | Verificarlo en el paso 1 del rollout, antes de construir encima |
| El subsistema no queda excluido por `--trim` | Medirlo en el prototipo; es condición para continuar |
| El trabajo no se integra upstream | Consultar a los maintainers de Bun antes del paso 2; decidir explícitamente si se continúa como fork |

---

## 6. Rollout & Testing

### Test Plan

* **Unit Testing.** Modelo de elementos, aplicación de parches, administración de recursos y propagación de eventos.
* **Integration Testing.** Interacción entre el runtime, el subsistema gráfico y los servicios del sistema operativo.
* **Headless Testing.** Ejecución sin pantalla: captura de imagen, volcado del árbol y entrada guionizada, ejecutable en CI.
* **Performance & Load Testing.** Interfaces complejas, múltiples ventanas, animaciones y operaciones asíncronas concurrentes.
* **Visual Testing.** Composición, layout, renderizado de texto y consistencia visual.
* **Platform Testing.** Sistemas operativos, configuraciones gráficas, dispositivos de entrada y escalas de pantalla.
* **Regression Testing.** La incorporación del subsistema no afecta las capacidades existentes de Bun ni el tamaño de los binarios que no lo usan.

### Migration / Backfill

No se requiere migración de datos ni modificaciones a aplicaciones existentes. La adopción es voluntaria.

### Deployment & Rollback Plan

1. **Prototipo de viabilidad.** Una plataforma, una ventana, cuatro primitivos (contenedor, texto, imagen, elemento presionable) parchados desde TypeScript, con el motor enlazado en un build de Bun y compilado con `bun compile --trim`. Produce las mediciones de la sección 1 y responde las preguntas de verificación de la sección 7.
2. **Decisión de continuidad.** Con los datos del prototipo: confirmar o cambiar el motor, fijar los umbrales de las métricas y acordar con los maintainers de Bun la vía de integración.
3. **Capacidades fundamentales.** Entrada de texto, scroll, múltiples ventanas, accesibilidad y pruebas sin pantalla.
4. **Renderizador de React** como validación de la interfaz de elementos, y sobre él la primera superficie del caso piloto (sección 8).
5. **Ampliación de plataformas.**
6. **Estabilización de las interfaces públicas.**
7. **Disponibilidad general.**

El subsistema puede deshabilitarse o excluirse en compilación sin comprometer las funcionalidades existentes del runtime.

---

## 7. Open Questions

### Por verificar en Rune

El [prototipo de viabilidad](../prototype/index.md) responde parte de estas preguntas; las que requieren una ventana siguen abiertas.

* ¿La API de embedding cubre creación, actualización, reordenamiento y eliminación de elementos, entradas de texto controladas y consulta de geometría, tal como declara?
* ¿El motor puede operar adjunto a una ventana provista por el host sin tomar el control del event loop en todas las plataformas objetivo?
* ¿Cuánto añade al binario, y cuánto de eso corresponde a la capa de GPU?
* ¿Qué tan frecuentes son los cambios incompatibles en la rama de desarrollo?
* ¿Cuál es el estado real de accesibilidad e IME por plataforma?

### De diseño

* ¿En qué hilo corre JavaScript y en cuál la interfaz, dado que macOS exige que la interfaz viva en el hilo principal? ¿El event loop de Bun bombea el del sistema operativo, o JavaScript se mueve a otro hilo?
* ¿Qué modelo de propiedad rige los elementos referenciados desde JavaScript: recolección de basura, liberación explícita o ambos?
* ¿Cuál es el formato de los parches y quién define su estabilidad?
* ¿Cómo se comporta la interfaz cuando el hilo de JavaScript está ocupado?
* ¿Cómo se expresan estilos y layout en la interfaz pública? El caso piloto favorece una forma cercana a clases utilitarias.
* ¿Qué contrato tiene la superficie de GPU: qué parte de WebGPU se expone, cómo se sincroniza su dibujo con el frame de la interfaz y cómo se comporta ante la pérdida del dispositivo?
* ¿Qué necesita un renderizador pensado para navegador para dibujar en la superficie de GPU fuera de uno (rasterizado de texto, carga de imágenes y fuentes), y qué parte de eso corresponde a este proyecto?
* ¿La misma superficie y el mismo código de dibujo deben poder ejecutarse en un navegador mediante WebAssembly, para que una aplicación comparta renderizador entre su interfaz nativa y una salida web?
* ¿Los componentes superpuestos accesibles (menús, diálogos, pestañas) se ofrecen como parte del proyecto o los construye cada aplicación sobre los mecanismos de capas y foco?
* ¿Cómo se integra el subsistema con `--trim` para que se elimine por completo cuando no se usa?

### De producto y proyecto

* ¿Qué plataformas forman parte del soporte inicial?
* ¿Qué garantías de accesibilidad forman parte del diseño inicial?
* ¿Qué umbrales de rendimiento y estabilidad determinan que el subsistema está listo para producción?
* ¿El objetivo es la integración upstream o un fork mantenido? ¿Qué opinan los maintainers de Bun?

---

## 8. Caso piloto

El diseño se valida contra una familia de aplicaciones de escritorio existentes, escritas en TypeScript sobre Bun, que hoy muestran su interfaz en una WebView del sistema. Sirven como fuente de requisitos reales y como línea base para las métricas de la sección 1.

### Características relevantes

* La lógica de cada aplicación vive en un proceso de Bun que sigue trabajando sin ventana. La interfaz es una capa que se abre y se cierra sin detenerlo.
* La interfaz está escrita en React, con estilos por clases utilitarias y componentes accesibles de terceros.
* Parte de las aplicaciones son paneles de listas y formularios; otra parte es contenido gráfico: edición de video, un editor vectorial con lienzo y animaciones por frame, dibujados hoy con un renderizador de terceros sobre la GPU.
* Las aplicaciones producen además una salida web que sirve el propio proceso de Bun para que la consuma otro programa. Esa salida no pasa por el subsistema gráfico y queda fuera de este diseño.

### Requisitos que aporta

| Necesidad del caso piloto | Efecto en este diseño |
| --- | --- |
| Proceso que vive sin ventana | Confirma el invariante de que nada gráfico se inicializa sin uso explícito; abrir y cerrar ventanas no afecta al resto del runtime |
| Interfaz en React | React es el framework de validación de la interfaz de elementos |
| Estilos por clases utilitarias | Orienta la forma de expresar estilos en la interfaz pública |
| Menús, diálogos, pestañas y paneles redimensionables accesibles | Los primitivos mínimos no bastan: hacen falta capas, foco, captura de entrada y roles de accesibilidad |
| Video, vistas previas y editor vectorial, dibujados por un renderizador que la aplicación ya tiene | Superficie de GPU con interfaz WebGPU, para reutilizar ese renderizador sin navegador |
| Bandeja, diálogos del sistema, enlaces externos, pantallas, marco de ventana sin barra de título | Lista concreta de integración con el sistema operativo |
| Una sola instancia por carpeta de datos | Queda en la aplicación; el subsistema solo debe permitir traer una ventana existente al frente |

### Orden de adopción

1. **Marco de ventana y paneles de listas y formularios.** Ejercita primitivos, layout, texto, entrada, scroll, componentes superpuestos e integración con el sistema operativo.
2. **Contenido sobre la superficie de GPU**: video y vistas previas.
3. **Editor con lienzo**, sobre la misma superficie.

Cada paso es una condición para el siguiente: si los paneles no alcanzan las métricas frente a la versión con WebView, no se continúa con el contenido gráfico.

---

## 9. Referencias

* [Bun v1.5](https://bun.sh/blog/bun-v1.5)
* [Rune](https://github.com/anomalyco/rune) y su [ARCHITECTURE.md](https://github.com/anomalyco/rune/blob/dev/ARCHITECTURE.md)
* [Native SDK (Vercel Labs)](https://github.com/vercel-labs/native)
* [Prototipo de viabilidad: hallazgos](../prototype/index.md)

---

Owners: TBD
Target dates: TBD
