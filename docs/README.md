# Canvexa Documentation

Welcome to the Canvexa documentation. Canvexa is a native 2D graphics and infinite canvas engine for React Native built on Skia V3 Graphite (`SkiaGraphiteView`) and UI-thread Worklets.

## Guides

| Document | Description |
|---|---|
| [Getting Started](getting-started.md) | Installation, peer dependencies, Expo/React Native setup, minimal canvas example, and local consumer smoke testing |
| [Compatibility Matrix](compatibility.md) | Verified toolchain, React Native / Expo / Skia V3 versions, iOS Metal & Android Vulkan 1.1+ requirements |
| [Upstream Skia Patches](upstream-patches.md) | Why downstream apps need zero patches, plus details on optional Skia V3 memory-lifecycle upstream PRs |
| [Roadmap](roadmap.md) | Planned capabilities and future extension areas |

## Architecture

| Document | Description |
|---|---|
| [Canvas Runtime & Public API](architecture/canvas-runtime.md) | `CanvasEngine`, `CanvasRuntime`, `CanvasProvider`, 9 reactive Hooks, `<CanvasView>`, widgets, and plugin model |
| [Cross-Runtime Scene Handoff](architecture/scene-handoff.md) | RN → UI Worklet scene encoding, bounded handoff queues, sparse deltas, ACK accounting, and recovery |
| [Resource Lifecycle & Memory Governance](architecture/resource-lifecycle.md) | 10-bucket `CanvasResourceLedger`, `AssetPinLedger`, and cross-runtime / GPU retirement contracts |
