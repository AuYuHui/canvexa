<div align="center">

# Canvexa · 拓画

**One Engine. Infinite Possibilities.**

A high-performance, extensible native 2D graphics and infinite canvas SDK for React Native, powered by Skia V3 Graphite (`SkiaGraphiteView` — Metal on iOS, Vulkan 1.1+ on Android) and UI-thread Worklets.

English | [简体中文](README.zh-CN.md)

[![npm @canvexa/core](https://img.shields.io/npm/v/@canvexa/core?label=%40canvexa%2Fcore)](https://www.npmjs.com/package/@canvexa/core)
[![npm @canvexa/react-native](https://img.shields.io/npm/v/@canvexa/react-native?label=%40canvexa%2Freact-native)](https://www.npmjs.com/package/@canvexa/react-native)
[![CI](https://github.com/AuYuHui/canvexa/actions/workflows/ci.yml/badge.svg)](https://github.com/AuYuHui/canvexa/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)

</div>

---

## Visual Capabilities

Real frames rendered directly by `@canvexa/core` + `@canvexa/react-native` on Skia V3 Graphite:

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/assets/sdk-paint-effects.png" alt="Gradients, aligned strokes, drop shadows, blur, masks, and blend modes" width="280" />
      <br />
      <sub><b>Vector Paint & Compositing</b><br />Gradients, shadows, blur, masks & 12 blend modes</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/sdk-selection-transform.png" alt="Multi-selection transform box, rotation handle, ports, labeled connector, and image fill" width="280" />
      <br />
      <sub><b>Multi-Selection & Graph Connectors</b><br />Affine transform grips, ports & labeled edges</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/sdk-batch-marquee.png" alt="Batch marquee selection across dense node graphs and ports" width="280" />
      <br />
      <sub><b>High-Density Marquee & Topology</b><br />1,000+ interactive nodes, live ports & edges</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <img src="docs/assets/sdk-rich-text.png" alt="Multi-script rich text: CJK, Latin, RTL Arabic, Devanagari conjuncts, and COLRv1 Color Emoji" width="280" />
      <br />
      <sub><b>Complex Scripts & Rich Text</b><br />CJK, RTL Arabic, Devanagari & Color Emoji via Skia Paragraph</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/sdk-large-scene-lod.png" alt="10,000-element scene with 100 concurrent images and LOD" width="280" />
      <br />
      <sub><b>10,000-Element Scenes & Image LOD</b><br />Spatial culling, async decoding & bounded memory</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/sdk-sksl-shader.png" alt="Custom SkSL runtime shader clipped to an even-odd Bezier path with dashed stroke" width="280" />
      <br />
      <sub><b>Custom SkSL Shaders & Paths</b><br />Runtime shaders, even-odd cutouts & dashed strokes</sub>
    </td>
  </tr>
</table>

---

## What Canvexa SDK Can Do & Handle

| Domain | Capabilities & Workloads Handled |
|---|---|
| **2D Primitives & Paint** | Built-in `rect`, `ellipse`, `arc`, `line`, `path`, `polygon`, `star`, `pen` (pressure-sensitive), `arrow`, `text`, `image`, and `group`/`frame`/`box` containers. Supports linear & radial gradients, aligned & dashed strokes, drop shadows, Gaussian blur, vector & alpha/luminance bitmap masks, 12 Skia blend modes, `saveLayer` group isolation, and custom **SkSL runtime shaders**. |
| **Large Scenes & 60/120 fps Rendering** | Handles **10,000+ elements and 100+ concurrent images** with viewport spatial culling, static `SkPicture` batching, camera-relative **Floating Origin** (jitter-free rendering at `±1,000,000` world coordinates), thumbnail ↔ original image LOD hysteresis, 4-state adaptive quality (`NORMAL` / `PRESSURE` / `SATURATED` / `RECOVERING`), and 10-bucket `CanvasResourceLedger` memory governance. |
| **UI-Thread Interaction & Editing** | All pan, focal zoom, inertia, marquee/lasso selection, multi-element affine transforms (move, resize, rotate, skew, flip), magnetic grid & smart alignment guides, nested group editing, path/connector control-point editing, image cropping, and hover/stylus input run on the **UI Worklet runtime** with zero per-frame React re-renders. |
| **Graph, Ports & Connectors** | Multi-port and dynamic-port nodes, connection validation & indexing (`getConnections`), built-in `straight`, `bezier`, `orthogonal`, and `rounded-orthogonal` routes plus custom route plugins, arrow markers, edge labels, drag-to-connect / reconnect, and cross-group routing. |
| **Layout & Containers** | Freeform positioning, absolute anchor constraints, container clipping & collapsible frames, built-in **Flex / Wrap / Grid** flow layout with padding/gap/auto-sizing, plus custom layout plugins. |
| **Rich Text, Native Input & Accessibility** | Multi-line CJK, Latin, RTL Arabic, Devanagari, and Color Emoji via Skia Paragraph + `CanvasFontRegistry`, span-level rich text formatting, constrained in-place native `TextInput` (with IME composition guard and explicit screen-mode fallback), and `CanvasSemantics` (VoiceOver, TalkBack, hardware keyboard navigation). |
| **Document Core, Animation & I/O** | Immutable versioned document, atomic transactions, undo/redo history, schema migration, unknown-type lossless preservation, crash-safe autosave journal, transform/camera/appearance timelines, animated GIF/WebP, optional `@canvexa/react-native/video` & `/audio` subpaths, frozen offscreen PNG/JPEG/WebP export, and editable SVG import/export. |
| **Extensibility & Widgets** | Register typed custom elements via `defineElement` (Skia, Composite JSX, Native, Hybrid), UI Worklet hit programs, custom tools/commands/input routes, layout/effect/I/O plugins via `engine.use(plugin)`. Ships Context-linked `Controls`, `CanvasToolbar`, `SelectionToolbar`, `CanvasAnchoredOverlay`, `CanvasPortal`, `CanvasMiniMap`, `CanvasScrollbars`, `CanvasInspector`, and canvas rulers. |

---

## Installation

```sh
pnpm add @canvexa/core @canvexa/react-native \
  react-native-skia react-native-reanimated react-native-worklets react-native-gesture-handler
```

- **Zero patches required** for downstream consumers — installs directly from npm.
- **Requirements**: React `>=19.0.0`, React Native `>=0.82.0` (verified on RN `0.88.1` / Expo `58.1.0`), `react-native-skia >=3.13.0` (Graphite), `react-native-reanimated >=4.0.0`, `react-native-worklets >=0.14.0`, `react-native-gesture-handler >=3.0.0`, iOS `16.4+` (Metal), Android API `26+` (Vulkan 1.1+).
- Optional media subpaths (`@canvexa/react-native/video`, `@canvexa/react-native/audio`) accept `expo-video` / `expo-audio` as optional peers.

See [Getting Started](docs/getting-started.md) and [Compatibility Matrix](docs/compatibility.md) for setup details.

---

## SDK Code Examples

### 1. Infinite Canvas with Nodes, Graph Connectors & Built-in Widgets

```tsx
import { useMemo } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { CanvasEngine } from '@canvexa/core';
import {
  Background,
  CanvasMiniMap,
  CanvasProvider,
  CanvasView,
  Controls,
  SelectionToolbar,
} from '@canvexa/react-native';

export function App() {
  const engine = useMemo(() => {
    const instance = new CanvasEngine('diagram');
    instance.transaction('Create nodes and edge', (tx) => {
      tx.create({
        id: 'source',
        type: 'rect',
        props: { x: 80, y: 120, width: 200, height: 100, fill: '#1E293B', stroke: '#60A5FA', strokeWidth: 2, cornerRadius: 12 },
      });
      tx.create({
        id: 'target',
        type: 'rect',
        props: { x: 400, y: 200, width: 200, height: 100, fill: '#1E293B', stroke: '#34D399', strokeWidth: 2, cornerRadius: 12 },
      });
      tx.create({
        id: 'edge-1',
        type: 'connector',
        props: {
          source: { kind: 'element', elementId: 'source' },
          target: { kind: 'element', elementId: 'target' },
          route: 'bezier',
          label: 'Depends on',
        },
      });
    });
    return instance;
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <CanvasProvider engine={engine}>
        <CanvasView engine={engine} style={{ flex: 1 }} enableInPlaceEditing showSemantics>
          <Background variant="dots" gap={24} majorGap={4} />
          <SelectionToolbar />
        </CanvasView>
        <CanvasMiniMap />
        <Controls />
      </CanvasProvider>
    </GestureHandlerRootView>
  );
}
```

### 2. Narrow Reactive Hooks (Zero Per-Frame Re-renders)

```tsx
import { Pressable, Text, View } from 'react-native';
import { useCommand, useHistory, useSelection, useViewport } from '@canvexa/react-native';

export function CanvasHud() {
  const { camera, fitAll } = useViewport();
  const { count } = useSelection();
  const { canUndo, canRedo, undo, redo } = useHistory();
  const { transaction } = useCommand();

  const addShape = () => {
    transaction('Add shape', (tx) => {
      tx.create({
        id: `rect-${Date.now()}`,
        type: 'rect',
        props: { x: 160, y: 160, width: 160, height: 100, fill: '#3B82F6', cornerRadius: 10 },
      });
    });
  };

  return (
    <View style={{ flexDirection: 'row', gap: 12, padding: 12 }}>
      <Text>{Math.round(camera.zoom * 100)}% · {count} selected</Text>
      <Pressable onPress={addShape}><Text>+ Add</Text></Pressable>
      <Pressable disabled={!canUndo} onPress={undo}><Text>Undo</Text></Pressable>
      <Pressable disabled={!canRedo} onPress={redo}><Text>Redo</Text></Pressable>
      <Pressable onPress={() => fitAll(48)}><Text>Fit</Text></Pressable>
    </View>
  );
}
```

### 3. Custom Element & Plugin (`defineElement` + `engine.use`)

```ts
import { CanvasEngine, defineElement, isJsonObject, type CanvasPlugin } from '@canvexa/core';

interface BadgeProps {
  readonly width: number;
  readonly height: number;
  readonly label: string;
}

const badgeDefinition = defineElement<BadgeProps>({
  type: 'custom.badge',
  version: 1,
  defaults: { width: 180, height: 64, label: 'Ready' },
  schema: (v): v is BadgeProps =>
    isJsonObject(v) && typeof v.width === 'number' && typeof v.height === 'number' && typeof v.label === 'string',
  prepare: (props) => ({
    bounds: [0, 0, props.width, props.height],
    ports: [
      { id: 'in', position: [0, props.height / 2], direction: 'in' },
      { id: 'out', position: [props.width, props.height / 2], direction: 'out' },
    ],
    draw: [
      { kind: 'rect', rect: [0, 0, props.width, props.height], radius: 10, fill: '#1E293B', stroke: { color: '#38BDF8', width: 2 } },
      { kind: 'text', rect: [12, 18, props.width - 24, props.height - 36], text: props.label, color: '#F8FAFC', fontSize: 16 },
    ],
  }),
});

const badgePlugin: CanvasPlugin = {
  id: 'custom.badge-plugin',
  elements: [badgeDefinition],
};

const engine = new CanvasEngine('extensible-canvas');
engine.use(badgePlugin);
```

More complete extension patterns (Composite JSX, UI hit worklets, custom tools, connector routes, layout/effect/I/O plugins, SkSL shaders, and native screen panels) are available in [packages/example-card](packages/example-card/src/index.tsx).

---

## Packages & Workspace

| Path | Package / Role |
|---|---|
| `packages/core` | `@canvexa/core` — Immutable document, element registry, transactions, history, `ElementHandle`, layout, graph connectors, animation, SVG/export/package I/O, `defineElement`, and `CanvasPlugin`. Subpaths: `.`, `./jsx-runtime`, `./svg`. |
| `packages/react-native` | `@canvexa/react-native` — `CanvasProvider`, `<CanvasView>`, `<Background>`, 9 Hooks, UI Worklet rendering & gestures, `NativeInPlaceTextEditor`, `CanvasSemantics`, `CanvasFontRegistry`, `CanvasResourceLedger`, widgets, and `DefaultGpuUnavailableView`. Subpaths: `.`, `./interaction`, `./video`, `./audio`. |
| `packages/example-card` | `@canvexa/example-card` — Reference extension package demonstrating Composite JSX, UI hit worklets, plugins, shaders, LOD, raster cache, and inspector adapters. |
| `examples/react-native-consumer` | Standalone external Expo consumer verifying `@canvexa/core` and `@canvexa/react-native` from packed `.tgz` tarballs with zero workspace imports. |
| `apps/benchmark` | `@canvexa/benchmark` — Native Expo benchmark harness hosting Skia Graphite workloads, memory/resource ledger probes, and fault recovery checks. |
| `apps/boards` | `@canvexa/boards` — Reference infinite whiteboard application built on the public SDK. |

---

## Documentation

Browse the full documentation index in [docs/README.md](docs/README.md):

- [Getting Started](docs/getting-started.md) — Installation, peer dependencies, Expo/RN setup, and standalone consumer testing
- [Compatibility Matrix](docs/compatibility.md) — Supported React Native, Expo, Skia V3, iOS, and Android baselines
- [Architecture](docs/architecture/canvas-runtime.md) — [Canvas Runtime](docs/architecture/canvas-runtime.md) · [Scene Handoff](docs/architecture/scene-handoff.md) · [Resource Lifecycle](docs/architecture/resource-lifecycle.md)
- [Upstream Skia Patches](docs/upstream-patches.md) — Why downstream consumers need zero patches and upstream Skia PR tracking
- [Roadmap](docs/roadmap.md) — Multi-viewport, real-time collaboration, streamed ultra-large documents, and more
- [Changelog](CHANGELOG.md) · [Third-Party Notices](THIRD_PARTY_NOTICES.md)

---

## Development & Verification

Use Node.js `22.22.1` and pnpm `12.21.0` from the repository root:

```sh
pnpm install --frozen-lockfile
pnpm build         # build all workspace packages
pnpm lint          # 1,000-line file gate + oxlint --deny-warnings
pnpm typecheck     # build + recursive TypeScript check
pnpm test          # build + Vitest suite (106 files / 538 tests)
python3 -B -m unittest discover -s apps/benchmark/tools -p test_hardening_capture.py
pnpm benchmark:bundle
```

## Releasing

Publishing `@canvexa/core` and `@canvexa/react-native` to npm is automated via [.github/workflows/release.yml](.github/workflows/release.yml):

1. Bump the matching `version` in `packages/core/package.json` and `packages/react-native/package.json` and update [CHANGELOG.md](CHANGELOG.md).
2. Ensure npm publishing credentials (`NPM_TOKEN` or npm Trusted Publishing OIDC) are configured for the `@canvexa` scope.
3. Push a matching Git tag (e.g. `git tag v0.1.0 && git push origin v0.1.0`), or trigger **Release SDK** manually with `dry_run: true` first.

## License

Licensed under the [Apache License, Version 2.0](LICENSE). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for third-party font and dependency attributions.
