# Changelog

All notable changes to Canvexa will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-04

Initial public release of `@canvexa/core` and `@canvexa/react-native`.

### Added

- **`@canvexa/core`**:
  - Immutable `CanvasEngine`, versioned document model, atomic transactions, undo/redo history, schema migration, and unknown-type preservation.
  - Built-in shapes (`rect`, `ellipse`, `arc`, `line`, `path`, `polygon`, `star`, `pen`, `arrow`, `text`, `image`), containers (`group`, `frame`, `box`), and graph connectors with ports and routing.
  - Layout and flow layout (`flex`, `wrap`, `grid`), smart snapping/guides, transform/camera/appearance timelines, rich text span formatting, autosave/journal persistence, and SVG / canvas package I/O.
  - Extensibility via `defineElement`, Composite JSX (`@canvexa/core/jsx-runtime`), `CanvasPlugin` (`engine.use`), custom tools, commands, connector routes, layout/effect/I/O plugins, and SkSL shaders.
- **`@canvexa/react-native`**:
  - `<CanvasProvider>`, `<CanvasView engine={engine}>`, `<Background variant="dots|lines|none" />`, and 9 reactive Hooks (`useCanvas`, `useCommand`, `useSelection`, `useViewport`, `useHistory`, `useConnectionState`, `useElement`, `useElementProperty`, `useElementConnections`).
  - UI Worklet rendering and interaction pipeline over Skia V3 Graphite (`SkiaGraphiteView`), including multi-selection, marquee/lasso, 8-handle transforms, snapping, connector dragging/reconnection, hover cursors, floating origin for large coordinates, and GPU fallback (`DefaultGpuUnavailableView`).
  - Widgets & overlays: `Controls`, `CanvasToolbar`, `SelectionToolbar`, `CanvasAnchoredOverlay`, `CanvasPortal`, `CanvasMiniMap`, `CanvasScrollbars`, `CanvasInspector`, and canvas rulers.
  - In-place and screen-mode native text editing (`NativeInPlaceTextEditor`, `NativeScreenInputHost`), `CanvasFontRegistry`, `CanvasSemantics`, image decoding/LOD/adaptive quality pipeline, optional `@canvexa/react-native/video` and `/audio` subpaths, and 10-bucket `CanvasResourceLedger`.
- **Apps & Tooling**:
  - `@canvexa/boards` infinite whiteboard showcase app, `@canvexa/benchmark` performance harness, `@canvexa/example-card` reference extension, and standalone packed-tarball consumer (`examples/react-native-consumer`).
  - GitHub Actions CI and automated npm release workflows.
