# `@canvexa/core`

Core immutable document model, element registry, transactions, history, layout, graph connectors, animation timelines, export/SVG I/O, and plugin contracts for the [Canvexa](https://github.com/AuYuHui/canvexa) infinite canvas engine.

## Installation

```sh
pnpm add @canvexa/core
```

For React Native rendering and UI-thread gesture handling, also install `@canvexa/react-native`.

## Subpath Exports

| Subpath | Purpose |
|---|---|
| `@canvexa/core` | `CanvasEngine`, `defineElement`, `ElementHandle`, transactions, history, connectors, snapping, timelines, export, autosave, and plugins |
| `@canvexa/core/jsx-runtime` | Canvas Composite JSX runtime for declarative custom element draw trees |
| `@canvexa/core/svg` | SVG import and export codecs |

## Basic Usage

```ts
import { CanvasEngine } from '@canvexa/core';

const engine = new CanvasEngine('demo');

engine.transaction('Add shape', (tx) => {
  tx.create({
    id: 'rect-1',
    type: 'rect',
    props: {
      x: 100,
      y: 120,
      width: 240,
      height: 140,
      fill: '#3B82F6',
      cornerRadius: 12,
    },
  });
});

engine.undo();
engine.redo();
```

## Documentation & License

- Full documentation: https://github.com/AuYuHui/canvexa
- License: [Apache-2.0](LICENSE)
