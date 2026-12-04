# Getting Started

This guide walks through installing `@canvexa/core` and `@canvexa/react-native` in a React Native or Expo project.

## Requirements

- **React**: `>=19.0.0`
- **React Native**: `>=0.82.0` (verified on React Native `0.88.1` + Expo `58.1.0`)
- **Rendering**: `react-native-skia >=3.13.0` (Skia V3 Graphite)
- **Interaction**: `react-native-reanimated >=4.0.0`, `react-native-worklets >=0.14.0`, `react-native-gesture-handler >=3.0.0`
- **Platforms**: iOS `16.4+` (Metal) and Android API `26+` with **Vulkan 1.1+**

See [Compatibility Matrix](compatibility.md) for the exact verified baseline.

## Installation

```sh
pnpm add @canvexa/core @canvexa/react-native \
  react-native-skia react-native-reanimated react-native-worklets react-native-gesture-handler
```

If you use the optional media subpaths (`@canvexa/react-native/video` or `@canvexa/react-native/audio`), also install `expo-video` and/or `expo-audio`.

Ensure `GestureHandlerRootView` wraps your app root (standard `react-native-gesture-handler` setup) and the Worklets/Reanimated Babel plugin is enabled in your project.

## Minimal Infinite Canvas

```tsx
import { useMemo } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { CanvasEngine } from '@canvexa/core';
import {
  Background,
  CanvasProvider,
  CanvasView,
  Controls,
  SelectionToolbar,
} from '@canvexa/react-native';

export function App() {
  const engine = useMemo(() => {
    const instance = new CanvasEngine('getting-started');
    instance.transaction('Seed elements', (tx) => {
      tx.create({
        id: 'card-a',
        type: 'rect',
        props: { x: 80, y: 120, width: 200, height: 120, fill: '#3B82F6', cornerRadius: 14 },
      });
      tx.create({
        id: 'card-b',
        type: 'rect',
        props: { x: 380, y: 180, width: 200, height: 120, fill: '#10B981', cornerRadius: 14 },
      });
    });
    return instance;
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <CanvasProvider engine={engine}>
        <CanvasView
          engine={engine}
          style={{ flex: 1 }}
          enableInPlaceEditing
          showSemantics
        >
          <Background variant="dots" gap={24} majorGap={4} />
          <SelectionToolbar />
        </CanvasView>
        <Controls />
      </CanvasProvider>
    </GestureHandlerRootView>
  );
}
```

## Reactive Hooks

Inside `<CanvasProvider>`, components can subscribe to narrow slices of engine state without triggering per-frame React re-renders during UI-thread gestures:

- `useCanvas()` — Access the `CanvasRuntime` and `CanvasEngine`
- `useCommand()` — Dispatch built-in and plugin commands through the unified command pipeline
- `useSelection()` — Observe selected element IDs and selection bounds
- `useViewport()` — Observe settled camera zoom/translation summaries
- `useHistory()` — Observe `canUndo` / `canRedo` and invoke undo/redo
- `useConnectionState()` — Observe active connector creation/reconnection state
- `useElement(id)` / `useElementProperty(id, key)` / `useElementConnections(id, portId?)` — Subscribe to individual elements or port connections

## Extending Canvexa

Register custom elements, tools, commands, or codecs via `defineElement` and `engine.use(plugin)`:

- Reference extension package: [packages/example-card](../packages/example-card/src/index.tsx)
- Full whiteboard showcase app: [apps/boards](../apps/boards/src/screens/BoardScreen.tsx)

## Testing Packed Tarballs Locally

To test `@canvexa/core` and `@canvexa/react-native` outside the monorepo as an external Expo app (with zero workspace imports and zero upstream patches):

```sh
scratch=$(mktemp -d "${TMPDIR:-/tmp}/canvexa-consumer.XXXXXXXX")
bash examples/react-native-consumer/materialize.sh "$scratch/app"
cd "$scratch/app"
pnpm install
pnpm typecheck
```
