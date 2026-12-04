# Resource Lifecycle & Memory Governance

`CanvasResourceLedger` tracks cross-runtime canvas resources by assigning traceable IDs, resource buckets, owner runtimes, generation scopes `(documentGeneration, surfaceGeneration?, gpuGeneration?)`, byte estimates, and multi-holder leases. Application caches retain the underlying handles while the ledger indexes metadata via `WeakMap` so each unique handle is counted once across multiple holders. When the final lease releases, the active entry is removed, `disposedCount` increments, and `assertZeroLeaks()` verifies clean teardown.

Implementation: [resource-ledger.ts](../../packages/react-native/src/resource-ledger.ts)

## Resource Buckets (`CANVAS_RESOURCE_BUCKETS`)

All 10 resource buckets are wired into `CanvasRuntime` and coordinated with `AssetPinLedger`:

| Bucket | Resource Kinds & Modules | Lifecycle Policy |
|---|---|---|
| `preparedScene` | `prepared-scene`, `worklet-capture`, `picture`, `path` ([scene-resource-lifecycle.ts](../../packages/react-native/src/scene-resource-lifecycle.ts)) | Deduplicated tracking for active/candidate scene handles; all leases release on unmount, generation change, or remount |
| `serializedScene` | `serialized-payload` ([scene-resource-lifecycle.ts](../../packages/react-native/src/scene-resource-lifecycle.ts)) | Tracks in-flight JS → UI payloads; released on matching ACK, cancellation, replacement, or teardown |
| `decodedImage` | `image` ([sdk-image-cache.ts](../../packages/react-native/src/sdk-image-cache.ts), [encoded-image-budget.ts](../../packages/react-native/src/encoded-image-budget.ts)) | Separates encoded staging from decoded bitmaps; respects active export pins before final disposal |
| `rasterCache` | `raster` ([sdk-raster-cache.ts](../../packages/react-native/src/sdk-raster-cache.ts)) | Scoped by `(documentGeneration, surfaceGeneration, gpuGeneration)` with bounded budget eviction and deterministic retirement |
| `animatedAtlas` | `animated-atlas` ([animated-image-playback.ts](../../packages/react-native/src/animated-image-playback.ts)) | Tracks GIF / animated WebP frame atlases; retires frame buffers cleanly on source swap or unmount |
| `recording` | `recording`, `gpu-texture` ([graphite-recording.ts](../../packages/react-native/src/graphite-recording.ts)) | `GraphiteRecordingTracker` isolates unsettled recordings across faults and four-stage recovery |
| `exportSnapshot` | `export` ([sdk-export.ts](../../packages/react-native/src/sdk-export.ts)) | Tracks frozen offscreen export snapshots from preparation through completion, error, or cancellation |
| `historyPin` | `history` ([export.ts](../../packages/core/src/export.ts), [history.ts](../../packages/core/src/history.ts)) | `AssetPinLedger` coordinates shared asset pins between undo history and offscreen export jobs |
| `nativeHost` | `native-host` ([native-inplace-editor.tsx](../../packages/react-native/src/native-inplace-editor.tsx), [font-registry.ts](../../packages/react-native/src/font-registry.ts)) | Tracks active in-place native editor routes and registered `CanvasFontRegistry` typefaces |
| `mediaBuffer` | `media-buffer` ([video.tsx](../../packages/react-native/src/video.tsx), [audio.tsx](../../packages/react-native/src/audio.tsx)) | Tracks optional `@canvexa/react-native/video` and `/audio` playback resources and resets on unmount |

## Lifecycle Principles

- **Multi-Holder Leases**: A single resource may transition across `preparing`, `prepared`, `active`, `pending`, `in-flight`, and `retired` stages while held by multiple valid owners (for example, an image visible on canvas and simultaneously pinned by an in-progress PNG export). Releasing one lease never invalidates another active holder.
- **No Unobserved Fabrication**: Native/GPU byte footprints that cannot be directly observed from JS are recorded explicitly as `null` rather than fabricated zeros.
- **Multi-View Safe GPU Purge**: `graphite-active-views.ts` maintains an active `GraphiteCanvas` view reference count so unmounting one canvas view never triggers a process-wide `Skia.purgeGpuResources()` while sibling views are still mounted. Normal teardown relies on deterministic disposal and platform memory pressure callbacks with zero manual GC calls.
