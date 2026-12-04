# Canvexa · 拓画

**One Engine. Infinite Possibilities.**

一个引擎，无限可能。

A high-performance, extensible native 2D graphics and infinite canvas engine for React Native, powered by Skia V3 Graphite (`SkiaGraphiteView`, Metal on iOS / Vulkan 1.1+ on Android).

## Workspace Structure

| Path | Package / Role |
|---|---|
| `packages/core` | `@canvexa/core` — Immutable Document, Registry, Transactions, History, `ElementHandle`, Layout, Graph Connectors, Animation, Export/SVG/Package, `defineElement`, and `CanvasPlugin` (`engine.use`). Subpaths: `.`, `./jsx-runtime`, `./svg`. |
| `packages/react-native` | `@canvexa/react-native` — `CanvasProvider`, `<CanvasView engine={engine}>`, `<Background />`, 9 §13.1 Hooks (`useCanvas`, `useCommand`, `useSelection`, `useViewport`, `useHistory`, `useConnectionState`, `useElement`, `useElementProperty`, `useElementConnections`), UI Worklet interaction/rendering, `NativeInPlaceTextEditor`, `CanvasSemantics`, `CanvasFontRegistry`, 10-bucket `CanvasResourceLedger`, and `DefaultGpuUnavailableView`. Subpaths: `.`, `./interaction`, `./video`, `./audio`. |
| `packages/example-card` | `@canvexa/example-card` — External reference extension covering Composite JSX, UI hit worklets, native screen adapters, tools, connector routes, layout/effect/IO plugins, SkSL shaders, LOD, raster cache, inspector, and appearance timelines. |
| `apps/benchmark` | `@canvexa/benchmark` — Native Expo benchmark hosting `SkiaGraphiteView` (with `Canvas` comparison baseline), B01–B11 workloads, and Stage 4 fault/ledger probes. |
| `examples/react-native-consumer` | Standalone external Expo consumer using `<CanvasProvider>` + `<CanvasView engine={engine}>` + 9 Hooks from packed `.tgz` SDKs (0 private imports). |

## Quick Usage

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

## Development & Verification

Use Node.js `22.22.1` and pnpm `12.21.0` from the repository root (see [compatibility matrix](docs/compatibility-matrix.md)).

```sh
pnpm install --frozen-lockfile
pnpm lint          # 1,000-line file gate + oxlint --deny-warnings
pnpm typecheck     # recursive TypeScript check
pnpm test          # recursive build + Vitest suite
python3 -B -m unittest discover -s apps/benchmark/tools -p test_hardening_capture.py
pnpm benchmark:bundle
```

Run the native Skia benchmark on iOS (`pnpm benchmark:ios`) or Android (`pnpm benchmark:android`, requires Vulkan 1.1+). To verify the standalone packed-tarball consumer outside the workspace, see [release-consumer.md](docs/profiles/release-consumer.md).

## Documentation

Browse the full documentation map in [docs/README.md](docs/README.md):

- **Feature & Release Tracking**: [Feature Parity Matrix (61 Feature IDs)](docs/feature-parity-matrix.md) · [Leafer / xyflow Audit](docs/releases/leafer-xyflow-audit.md) · [P0 Manifest](docs/releases/p0.md) · [P1 Manifest](docs/releases/p1.md) · [P2 Index](docs/releases/p2.md) · [Review Traceability (R01–R12)](docs/review-traceability.md)
- **Architecture & ADRs**: [Canvas Runtime](docs/architecture/canvas-runtime.md) · [Scene Handoff](docs/architecture/scene-handoff.md) · [Resource Lifecycle](docs/architecture/resource-lifecycle.md) · [ADR-01..08](docs/adr/ADR-01.md)
- **Build, Provenance & Profiles**: [Compatibility Matrix](docs/compatibility-matrix.md) · [Provenance & Licenses](docs/provenance.md) · [64 Profile & Benchmark Records](docs/profiles/README.md) · [M0 Reproduction](docs/wp/WP01/P0/reproduction.md)
