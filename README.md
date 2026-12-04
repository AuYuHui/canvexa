# Canvexa · 拓画

**One Engine. Infinite Possibilities.**

一个引擎，无限可能。

A high-performance, extensible native 2D graphics and infinite canvas engine for React Native, powered by Skia V3 Graphite (`SkiaGraphiteView` — Metal on iOS, Vulkan 1.1+ on Android) and UI-thread Worklets.

## Highlights

- **UI-Thread Rendering & Interaction**: Smooth 60/120 fps pan, focal zoom, inertia, lasso/marquee selection, multi-element affine transforms, snapping, and connector routing executed on the UI Worklet runtime without per-frame React re-renders.
- **Immutable Document Core (`@canvexa/core`)**: Versioned immutable scene document, atomic transactions, undo/redo history, schema migration, unknown-type preservation, graph connector indexing, layout & flow engines, timelines, and SVG/JSON/package I/O.
- **React Native SDK (`@canvexa/react-native`)**: `<CanvasProvider>`, `<CanvasView engine={engine}>`, `<Background />`, 9 reactive Hooks (`useCanvas`, `useCommand`, `useSelection`, `useViewport`, `useHistory`, `useConnectionState`, `useElement`, `useElementProperty`, `useElementConnections`), floating overlays, controls, MiniMap, scrollbars, rulers, inspector, in-place text editing, accessibility semantics, and a 10-bucket `CanvasResourceLedger`.
- **Extensible Plugin & Element System**: Register custom elements via `defineElement`, Composite JSX (`@canvexa/core/jsx-runtime`), custom tools, commands, connector routes, layout/effect/I/O plugins, SkSL shaders, and native screen panels via `engine.use(plugin)`.

## Packages & Apps

| Path | Package / Role |
|---|---|
| `packages/core` | `@canvexa/core` — Immutable document, element registry, transactions, history, `ElementHandle`, layout, graph connectors, animation, SVG/export/package I/O, `defineElement`, and `CanvasPlugin`. Subpaths: `.`, `./jsx-runtime`, `./svg`. |
| `packages/react-native` | `@canvexa/react-native` — `CanvasProvider`, `<CanvasView>`, `<Background>`, Hooks, UI Worklet gestures/rendering, `NativeInPlaceTextEditor`, `CanvasSemantics`, `CanvasFontRegistry`, `CanvasResourceLedger`, and `DefaultGpuUnavailableView`. Subpaths: `.`, `./interaction`, `./video`, `./audio`. |
| `apps/boards` | `@canvexa/boards` — Full-featured cross-platform infinite whiteboard showcase built on the public Canvexa SDK (sticky notes, shapes, connectors, pen drawing, rich text, images, contextual formatting toolbar, dark/light themes). |
| `apps/benchmark` | `@canvexa/benchmark` — Native Expo benchmark app hosting `SkiaGraphiteView` workloads, memory/resource ledger probes, and fault recovery checks. |
| `packages/example-card` | `@canvexa/example-card` — Reference extension package demonstrating Composite JSX, UI hit worklets, native screen adapters, custom tools, connector routes, layout/effect/I/O plugins, shaders, LOD, raster cache, inspector, and appearance timelines. |
| `examples/react-native-consumer` | Standalone external Expo consumer verifying `@canvexa/core` and `@canvexa/react-native` from packed `.tgz` tarballs with zero workspace imports. |

## Quick Start

Install the core and React Native packages along with required peer dependencies (see [Getting Started](docs/getting-started.md) and [Compatibility](docs/compatibility.md) for full setup):

```sh
pnpm add @canvexa/core @canvexa/react-native
```

Minimal infinite canvas:

```tsx
import { CanvasEngine } from '@canvexa/core';
import {
  Background,
  CanvasProvider,
  CanvasView,
  Controls,
  SelectionToolbar,
} from '@canvexa/react-native';

const engine = new CanvasEngine('my-canvas');

export function App() {
  return (
    <CanvasProvider engine={engine}>
      <CanvasView engine={engine} style={{ flex: 1 }} enableInPlaceEditing showSemantics>
        <Background variant="dots" gap={24} majorGap={4} />
        <SelectionToolbar />
      </CanvasView>
      <Controls />
    </CanvasProvider>
  );
}
```

## Documentation

Browse the full documentation index in [docs/README.md](docs/README.md):

- [Getting Started](docs/getting-started.md) — Installation, peer dependencies, Expo/RN setup, and standalone consumer testing
- [Compatibility Matrix](docs/compatibility.md) — Supported React Native, Expo, Skia V3, iOS, and Android baselines
- [Architecture](docs/architecture/canvas-runtime.md) — [Canvas Runtime](docs/architecture/canvas-runtime.md) · [Scene Handoff](docs/architecture/scene-handoff.md) · [Resource Lifecycle](docs/architecture/resource-lifecycle.md)
- [Upstream Skia Patches](docs/upstream-patches.md) — Optional Skia resource-lifecycle patches and upstream PR tracking
- [Roadmap](docs/roadmap.md) — Upcoming capabilities and extension areas
- [Changelog](CHANGELOG.md) · [Third-Party Notices](THIRD_PARTY_NOTICES.md)

## Development & Verification

Use Node.js `22.22.1` and pnpm `12.21.0` from the repository root:

```sh
pnpm install --frozen-lockfile
pnpm build         # build all workspace packages
pnpm lint          # 1,000-line file gate + oxlint --deny-warnings
pnpm typecheck     # build + recursive TypeScript check
pnpm test          # build + Vitest suite
python3 -B -m unittest discover -s apps/benchmark/tools -p test_hardening_capture.py
pnpm benchmark:bundle
```

Run the showcase or benchmark app natively on iOS / Android (Android requires Vulkan 1.1+):

```sh
pnpm boards:ios        # or pnpm boards:android
pnpm benchmark:ios     # or pnpm benchmark:android
```

## Releasing

Publishing `@canvexa/core` and `@canvexa/react-native` to npm is automated via [.github/workflows/release.yml](.github/workflows/release.yml):

1. Bump the matching `version` in `packages/core/package.json` and `packages/react-native/package.json` and update [CHANGELOG.md](CHANGELOG.md).
2. Configure the `NPM_TOKEN` repository secret (or npm Trusted Publishing OIDC) with publish access to the `@canvexa` scope.
3. Push a matching Git tag (e.g. `git tag v0.1.0 && git push origin v0.1.0`), or trigger `Release SDK` manually with `dry_run: true` first to verify packaging and consumer smoke tests.

## License

Licensed under the [Apache License, Version 2.0](LICENSE). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for third-party font and dependency attributions.
