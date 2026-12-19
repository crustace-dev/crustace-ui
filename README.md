# Crustace UI

Interfaces gráficas nativas para Bun: aplicaciones de escritorio 100% TypeScript, sin WebView ni motor de navegador.

- [Design doc](docs/design-docs/index.md)
- [Prototipo de viabilidad: hallazgos](docs/prototype/index.md)

## Prototipo

`native/` es una biblioteca en Rust sobre la API de embedding de [Rune](https://github.com/anomalyco/rune); `packages/crustace/` es la capa TypeScript que la maneja desde Bun. Por ahora corre sin ventana.

```sh
bun install
bun run build:native
bun test
bun run example
```
