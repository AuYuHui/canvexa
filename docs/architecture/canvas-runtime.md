# Canvas Runtime Architecture & Public API

Canvexa separates **authoritative document mutations** (on the React Native JS runtime) from **frame-rate-critical rendering and gesture interaction** (on the UI Worklet runtime).

## Core Modules

| Module | Responsibilities & Source |
|---|---|
| `CanvasEngine` | Single authoritative mutable owner for Document state, Element Registry, History, atomic transactions, `ElementHandle`, `AssetPinLedger`, and scene revisions. Supports `defineElement`, `engine.use(plugin)`, `nodeTypes`/`edgeTypes`, and subscriptions. ([engine.ts](../../packages/core/src/engine.ts), [define-element.ts](../../packages/core/src/define-element.ts), [plugin.ts](../../packages/core/src/plugin.ts)) |
| `CanvasRuntime` & `CanvasProvider` | Binds a `CanvasEngine` instance to viewport state, unified command dispatch, narrow subscription snapshots, background grid configuration, selection/toolbar summaries, and a 10-bucket `CanvasResourceLedger`. Unmounting releases viewport bindings without destroying caller-owned engine state. ([canvas-runtime.ts](../../packages/react-native/src/canvas-runtime.ts), [canvas-provider.tsx](../../packages/react-native/src/canvas-provider.tsx)) |
| Reactive Hooks (9) | `useCanvas`, `useCommand`, `useElement`, `useElementProperty`, `useElementConnections`, `useSelection`, `useConnectionState`, `useViewport`, and `useHistory`, exported from `@canvexa/react-native`. ([hooks.ts](../../packages/react-native/src/hooks.ts)) |
| `CanvasView` | Unified production entry `<CanvasView engine={engine}>` driving `SceneHandoff`, UI-thread camera & gesture arbitration (selection, marquee/lasso, transforms, snapping, connector drag/reconnect, multi-touch takeover), `<Background />` infinite grid, constrained in-place `TextInput` host (`enableInPlaceEditing`), `CanvasSemantics` (`showSemantics`), and `DefaultGpuUnavailableView`. Also supports a controlled-frame mode for custom hosts. ([canvas-view.tsx](../../packages/react-native/src/canvas-view.tsx)) |
| Widgets & Overlays | `Controls` / `CanvasControls`, `CanvasToolbar`, `SelectionToolbar`, `CanvasAnchoredOverlay`, `CanvasPortal`, `CanvasMiniMap`, `CanvasScrollbars`, `CanvasInspector`, and `<Background variant="dots\|lines\|none" />` consume `CanvasProvider` context by default while accepting explicit prop overrides. |

## Public API Semantics

- **`useCanvas` / `useCommand`**: Provide stable runtime access and a single command pipeline shared across widgets, touch gestures, keyboard navigation, and programmatic actions. Commands settle atomically through `CanvasEngine` transactions and `SceneStamp` receipts.
- **`useElement` / `useElementProperty` / `useElementConnections`**: Subscribe to narrow slices of an element or its connected edges. Element identities are scoped by `documentGeneration`; replacing a document increments `documentGeneration` via `replaceDocument`.
- **`useSelection` / `useConnectionState` / `useViewport` / `useHistory`**: Publish settled state summaries to React. Per-frame gesture poses and raw pointer streams remain strictly inside the UI Worklet runtime and do not trigger React re-renders on every frame.

## Execution & Resource Boundaries

- **Runtime Split**: Document writes occur on the JS runtime; the UI Worklet runtime holds validated `SceneStamp` snapshots, `ReadyPresentationUnit`s, camera state, gesture previews, and selection chrome; image decoding and rasterization run on bounded async lanes. New Graphite producers validate `surfaceGeneration` and `gpuGeneration` so stale callbacks are ignored.
- **In-Place Text Editing & Fallback**: `NativeInPlaceTextEditor` enforces a single-host budget (`IN_PLACE_HOST_BUDGET = 1`) and static-camera eligibility, with deferred IME composition guards, focus/prepare timeouts, draft recovery, and explicit fallback to `NativeScreenInputHost`.
- **Unified Resource Governance**: Each `CanvasRuntime` owns a 10-bucket `CanvasResourceLedger` coordinating scene snapshots, decoded images, raster caches, animated atlases, Graphite recordings, offscreen exports, history pins, native hosts, and media buffers. See [Resource Lifecycle](resource-lifecycle.md).
