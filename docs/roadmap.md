# Roadmap

Canvexa `0.1.0` delivers the core document engine, Skia V3 Graphite UI-thread renderer, editing/transform/connector toolset, plugin system, and whiteboard showcase app. Planned post-`0.1.0` directions include:

## Major Architecture Initiatives

- **Multi-Viewport & Linked Cameras**: Multiple `CanvasView` surfaces bound to the same `CanvasEngine` with independent camera poses, shared scene projections, and coordinated input isolation.
- **Real-Time Collaboration**: CRDT/OT transport adapters layered over `CanvasEngine` atomic transactions, ordered remote commits, presence cursors, and per-user undo isolation.
- **Streamed Ultra-Large Documents**: Spatial chunk paging and streaming admission for documents exceeding 100,000+ elements within strict memory budgets.
- **Arbitrary Native Composition**: Interleaved native view / GPU texture composition inside arbitrary z-order canvas layers while preserving input routing and export semantics.

## Additional Planned Capabilities

- **Vector & Geometry**: Boolean path operations (union, subtract, intersect, exclude), stroke-to-path expansion, and advanced vector shape primitives.
- **Layout & Graph**: Obstacle-avoiding orthogonal connector routing, automatic graph layout adapters, and advanced constraint solving.
- **Export & Interop**: Multi-page PDF export and expanded third-party vector/whiteboard exchange formats.
- **Ecosystem**: Expanded plugin templates, prebuilt UI kits, and broader physical-device benchmark coverage across mid-range and low-end Android/iOS hardware.
