# Cross-Runtime Scene Handoff

`CanvasEngine` retains the single authoritative `Document`, `SceneStamp`, and command ledger on the React Native JS runtime. `<CanvasView engine={engine}>` synchronizes immutable scene snapshots and sparse deltas to the UI Worklet runtime through `SceneHandoff` and a bounded UI mailbox.

See also: [Canvas Runtime](canvas-runtime.md) · [Resource Lifecycle](resource-lifecycle.md)

## Handoff Pipeline Stages

| Stage | Owner & Visibility | Transfer & Backpressure Contract |
|---|---|---|
| **Preparing / Published** | JS runtime prepares the latest scene revision | Bounded queue holds at most one in-flight packet, one ordered pending candidate, and one coalesced deferred prepare request |
| **Transferred** | Passed across Worklets as a one-shot argument to the UI mailbox receiver | UI runtime materializes the packet into a candidate slot without swapping the currently rendered frame |
| **Installed / Activated** | UI runtime validates packet stamp, counts, and handles; sparse deltas require an exact active base revision | Atomically swaps the effective scene and publishes a lightweight ACK back to JS; failures retain the previous active frame |
| **Submitted / Presented** | Single Skia Graphite producer records the active frame along the pass schedule | Render submission and native presentation barriers are tracked separately |
| **Retired / Released** | Superseded revisions, unmounts, or faults drop application references | Cross-runtime snapshots, caches, exports, and recordings retire independently per owner |

## Encoding, Budgets & Recovery

- **Full Snapshot Transfer**: Pure scene data travels as a serialized JSON payload alongside a deduplicated handle table (Skia paths, pictures, images, worklets, and typed arrays) so node order, clips, spatial index, ports, and resource references activate atomically on the UI runtime.
- **Admission Budgets**:
  - Full candidate admission budget: `64 MiB` estimated upper bound and `50,000` handles (separate from downstream GPU texture allocations).
  - Sparse delta budget: `512 KiB` payload limit and `10 s` base age window before promoting to a full snapshot.
- **ACK & Timeout Recovery**: After dispatch, the handoff coordinator probes after `700 ms`, performs at most one full-snapshot retry, and transitions to a visible waiting state after an additional `1,500 ms`. Paused UI / background intervals do not count against ACK deadlines. Malformed packets, stale generations, and mismatched delta bases are rejected safely, and duplicate ACKs settle at most once.

Implementation references: [scene-handoff.ts](../../packages/react-native/src/scene-handoff.ts) · [scene-snapshot-transfer.ts](../../packages/react-native/src/scene-snapshot-transfer.ts)
