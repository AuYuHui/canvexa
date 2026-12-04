# `@canvexa/react-native`

High-performance React Native infinite canvas view, UI-thread Worklet interaction pipeline, Skia V3 Graphite renderer, Hooks, and widgets for [Canvexa](https://github.com/AuYuHui/canvexa).

## Installation

```sh
pnpm add @canvexa/core @canvexa/react-native
```

### Peer Dependencies

`@canvexa/react-native` requires React Native with Skia V3 Graphite (`SkiaGraphiteView`), Reanimated 4+, Worklets 0.14+, and Gesture Handler 3+:

```sh
pnpm add react-native-skia react-native-reanimated react-native-worklets react-native-gesture-handler
```

Optional media subpaths (`@canvexa/react-native/video` and `@canvexa/react-native/audio`) use `expo-video` and `expo-audio` as optional peer dependencies.

## Subpath Exports

| Subpath | Purpose |
|---|---|
| `@canvexa/react-native` | `CanvasProvider`, `CanvasView`, `Background`, 9 reactive Hooks, `Controls`, `CanvasToolbar`, `SelectionToolbar`, `CanvasAnchoredOverlay`, `CanvasPortal`, `CanvasMiniMap`, `CanvasScrollbars`, `CanvasInspector`, `NativeInPlaceTextEditor`, `CanvasSemantics`, `CanvasFontRegistry`, `CanvasResourceLedger` |
| `@canvexa/react-native/interaction` | Low-level UI Worklet scene handoff, hit testing, touch sessions, and definition installation helpers |
| `@canvexa/react-native/video` | Optional video element playback surface (`expo-video`) |
| `@canvexa/react-native/audio` | Optional audio element playback surface (`expo-audio`) |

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

export function CanvasScreen() {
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

## Documentation & License

- Getting Started & Compatibility: https://github.com/AuYuHui/canvexa/tree/main/docs
- License: [Apache-2.0](LICENSE)
