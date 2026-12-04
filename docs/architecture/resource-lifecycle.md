# 画布资源持有与退休

`CanvasResourceLedger` 为应用层跨 Runtime 资源分配可追踪 ID，记录桶分类、资源类型、Owner Runtime、创建时间、代际作用域 `(documentGeneration, surfaceGeneration?, gpuGeneration?)`、大小依据与多持有者 lease。应用仍通过各自缓存与任务保有真实对象；Ledger 以 `WeakMap` 弱索引辨识本地等同句柄并仅存元数据。同一对象跨多持有者只计一次字节；最后一个 lease 释放时移除活动项、累计 `disposedCount` 并保留最新终结记录，配合 `assertZeroLeaks()` 校验零泄漏。[Ledger 实现](../../packages/react-native/src/resource-ledger.ts)

## 10 桶全链路接线（`CANVAS_RESOURCE_BUCKETS`）

Stage 1B / 2A 已将全部 10 个规范资源桶接入 `CanvasResourceLedger`，并与 `CanvasRuntime` 及 `AssetPinLedger` 联动：

| 桶 (`CanvasResourceBucket`) | 对应 `kind` 与接入模块 | 当前代码与模拟器覆盖 | 仍需物理真机观测 |
|---|---|---|---|
| `preparedScene` | `prepared-scene`、`worklet-capture`、`picture`、`path` · [SceneResourceLifecycle](../../packages/react-native/src/scene-resource-lifecycle.ts) | 活动/候选投影句柄去重记账，卸载/换代/重挂时显式释放全部 lease | Worklets mapper 内部析构时刻与原生 Picture/Path 实际物理字节 |
| `serializedScene` | `serialized-payload` · [SceneResourceLifecycle](../../packages/react-native/src/scene-resource-lifecycle.ts) | RN → UI 传输 payload 在途登记，版本匹配 ACK / 取消 / 替换 / 退出时释放 | Hermes 跨 Runtime 序列化临时堆回收时点 |
| `decodedImage` | `image` · [sdk-image-cache.ts](../../packages/react-native/src/sdk-image-cache.ts) / [encoded-image-budget.ts](../../packages/react-native/src/encoded-image-budget.ts) | 编码暂存与解码位图分账，修复已发布图像逐出释放泄漏；删除撤销画布 lease 而保留导出 pin | 底层 GPU 纹理驻留与原生堆 `heapprofd` 释放时点 |
| `rasterCache` | `raster` · [sdk-raster-cache.ts](../../packages/react-native/src/sdk-raster-cache.ts) | 按 `(documentGeneration, surfaceGeneration, gpuGeneration)` 与预算淘汰，析构路径接入零泄漏退休 | 真实硬件 GPU 纹理池峰值与驱动级驱逐行为 |
| `animatedAtlas` | `animated-atlas` · [animated-image-playback.ts](../../packages/react-native/src/animated-image-playback.ts) | GIF / 动态 WebP 帧缓冲统一入账，修复换源/卸载帧退休泄漏并通过 25 轮零泄漏单测 | 物理设备长时间连续播放的解码器与纹理驻留 |
| `recording` | `recording`、`gpu-texture` · [graphite-recording.ts](../../packages/react-native/src/graphite-recording.ts) | `GraphiteRecordingTracker` 跟踪活跃/未结录制 lease，异常隔离与四阶段故障恢复不提前误释放 | 提交后至 GPU 队列真正完成及驱动 `gpu.lost` 时的底层释放 |
| `exportSnapshot` | `export` · [sdk-export.ts](../../packages/react-native/src/sdk-export.ts) | 冻结快照从准备、离屏录制到成功/失败/取消全阶段记账，受单作业与像素上限约束 | 离屏 Surface 硬件 GPU 峰值与取消竞态边界 |
| `historyPin` | `history` · [export.ts](../../packages/core/src/export.ts) (`AssetPinLedger`) / [history.ts](../../packages/core/src/history.ts) | History 与 Export 共享 `AssetPinLedger` 资产引用计数，撤销栈裁剪或导出结束自动解 pin | 大文档长历史栈与离屏导出并发时的真机内存峰值 |
| `nativeHost` | `native-host` · [native-inplace-editor.tsx](../../packages/react-native/src/native-inplace-editor.tsx) / [font-registry.ts](../../packages/react-native/src/font-registry.ts) | 受限原位编辑器路由会话与公开 `CanvasFontRegistry` 字体资源按生命周期入账与释放 | 真机原生视图层及系统字体缓存物理占用 |
| `mediaBuffer` | `media-buffer` · [video.tsx](../../packages/react-native/src/video.tsx) / [audio.tsx](../../packages/react-native/src/audio.tsx) | 可选子路径 `@canvexa/react-native/video` 与 `/audio` 播放器缓冲入账，换源/卸载自动归零 | 真机解码器硬件缓冲与多媒长稳物理驻留 |

## 阶段模型、诚实计量与验收现状

- **全生命周期阶段**：同一资源可在 `preparing`、`prepared`、`active`、`pending`、`in-flight`、`retired` 间流转并同时存在多个合法 holder；某个 holder 释放不会误伤其他有效 holder。
- **诚实空值口径**：未直接观测到的底层驱动/GPU 字节在 Ledger 中显式记录为 `null` 而非伪造 `0`；`recording.dispose` 仅释放当前后端允许释放的 wrapper，`submit` 成功或队列暂空不充当 GPU 退休或画面实际呈现证据。
- **验证状态（2026-12-04）**：
  - **正式 SDK 资源治理收敛（H1-03D）**：`GraphiteCanvas` 接入活跃视图引用计数（`graphite-active-views.ts`）防止单视图卸载误触发全局 `Skia.purgeGpuResources()`，修复 `handleFault` 依赖导致的重复重建，统一卸载 UI-barrier；`SceneResourceLifecycle` / `useEngineSceneHandoff` 接入 `runtime.resourceLedger`、增量 `publishDelta`、缓存句柄 `isProtected` 保护与 150 ms 延迟 `flushRetired()`；`useCanvasAnimatedImageAtlas` 与 `useCanvasImages` 补齐退休排水与导出 pin 延期释放；正常卸载路径**零主动 GC**（已移除全部 `__workletsCollectGarbage()` 调用）。
  - **代码与双端模拟器已闭环**：`packages/react-native/test/resource-lifecycle-soak.test.ts`（25 轮零泄漏）、`packages/react-native/test/h1-h2-hardening-regressions.test.ts`（5/5）与双端模拟器 20 轮 `CanvasResourceLedger` 探针全绿。
  - **Android 物理真机 30 min E12 混合长稳 `PASS`**：Redmi `23049RAD8C` 使用 Candidate C（纯官方 `worklets@0.14.1` + 66 行 Skia 资源补丁，零主动 GC，同进程 PID `19352`，9 轮混合负载 31.00 min）暖态基线至最终静置 PSS 净增 **`+15,188 KiB`（`+14.83 MiB` ≤ `max(32 MiB, 10%)`）**，Lap 2→9 平台斜率 `−5,154 KiB`，正式关闭历史 Android E12 `FAIL`。iOS 30 min E12 与 profileable Release `heapprofd` 栈归属仍待补齐。[H1 验收](../wp/WP11/P0/h1-acceptance.md) · [补丁审计](../wp/WP11/P0/patch-audit.md) · [ADR-05](../adr/ADR-05.md)
