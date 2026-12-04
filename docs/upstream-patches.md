# Upstream Skia Patches

## Do SDK Consumers Need Any Patches?

**No.** Downstream apps installing `@canvexa/core` and `@canvexa/react-native` do **not** need to apply any patches to `react-native-skia`, `react-native-worklets`, or `saxes`.

`@canvexa/react-native` feature-detects optional native disposal hooks (such as `ParagraphBuilder.dispose` and `Skia.purgeGpuResources`) with `typeof === 'function'` guards and degrades cleanly on stock `react-native-skia >=3.13.0`.

## Monorepo Patch (`patches/react-native-skia@3.13.1.patch`)

The workspace root retains a single pnpm patch for `react-native-skia@3.13.1` containing two independent parts:

### 1. Graphite Resource-Lifecycle Improvements (Upstream PRs Open)

These three targeted C++ fixes improve memory reclamation under heavy image/text cycling and unmount workloads, and have been submitted upstream to `wcandillon/react-native-skia`:

1. **Trim Graphite upload recorder** (`cpp/rnskia/RNDawnContext.h`): Also call `trimThreadIfDue()` for `uploadSlot().recorder` when submitting texture upload recordings — [wcandillon/react-native-skia#4590](https://github.com/wcandillon/react-native-skia/pull/4590).
2. **Invalidate cached image textures during GPU purge** (`cpp/api/JsiSkApi.h`, `cpp/rnskia/RNSkGpuPurge.h`): Call `ImageProvider::invalidateAll()` before purging thread recorders when all active `GraphiteCanvas` views unmount — [wcandillon/react-native-skia#4591](https://github.com/wcandillon/react-native-skia/pull/4591).
3. **Deterministic `ParagraphBuilder.dispose()`** (`cpp/api/JsiSkParagraphBuilder.h`): Expose idempotent `dispose()` on `JsiSkParagraphBuilder` to release C++ `ParagraphBuilder` and `FontCollection` handles deterministically during dense text relayout — [wcandillon/react-native-skia#4592](https://github.com/wcandillon/react-native-skia/pull/4592).

Once these upstream PRs land in a published `react-native-skia` release, those hunks will be dropped from the workspace patch.

### 2. Benchmark-Only iOS Metal Weak-Import Hooks

`apple/SkiaView.mm` and `cpp/rnskia/RNSkWindowSurface.cpp` declare `__attribute__((weak_import))` C hooks used exclusively by `apps/benchmark` on iOS to sample `MTLDrawable.presentedTime` and read back rendered textures. In apps that do not link the benchmark probe module, these weak symbols resolve to `NULL` with zero runtime overhead.
