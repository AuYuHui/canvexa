# ADR-05: 呈现观测方法、质量包络与资源预算冻结

- **状态**：Accepted（Stage 1B / 2A / 3B / 4 已完成 10 桶全链路 `CanvasResourceLedger` 接线、B03/重挂释放泄漏修复、显式 4 态 `QualityState` 及双端 Release 模拟器 20 轮零泄漏探针 `live=0/bytes=0/leaked=0`；`P0-PERFORMANCE-02` 与 H1-02 仍因 30 min 物理真机长稳复测及实机呈现延后保持 `BLOCKED`/`FAIL`）
- **日期**：2026-12-03
- **规格依据**：实施与验收规范 v1.1 §11.3、§11.6–11.9、§16.1–16.6、§18.1–18.2
- **工程基线**：`734444b`（锁文件与发布配置见 [release-profile.md](../wp/WP00/P0/release-profile.md)）
- **Owner**：Performance, Observability & Release Acceptance Owner
- **关联 Gate**：M0（WP0 / WP1）、M2（WP11 / WP17.P0）、M3（WP17.P1）

## 1. 问题与约束

移动端图形引擎的验收极易因“把 CPU/提交次数冒充屏幕帧率”“用静默降质换取帧率”或“忽略跨 Runtime / 原生堆滞留”而产生虚假通过。必须冻结四项刚性规则：

1. **体验指标与工作量诊断严格分离（ARC-22、§16.3）**：实际呈现间隔与输入到可见反馈因果延迟为体验指标；Worklet 录制耗时、RN prepare 耗时与 `pendingFrames` 仅用于归因诊断，绝不可互相替代。
2. **禁止虚假观测与跨环境冒充（§16.1、§16.3）**：开发模式、模拟器帧时间、JS/RAF callback FPS、React render 次数、`submit()` 返回、`pendingFrames === 0` 或 60 fps 录屏均不得充当真机物理呈现与 120 Hz 逐帧零空窗证据。
3. **显式质量状态机（§16.5）**：压力降级与正常质量性能分别验收，禁止在正常负载测试中偷偷删节点、降分辨率或关闭效果。
4. **全链路有界与统一资源总账（ARC-15、ARC-16、§11.6）**：所有通道队列均有数量/字节/年龄上限，跨持有者/跨执行域资源统一入账、去重计字节、按代际退休，且不得以丢弃已接受命令或草稿换取有界。

## 2. 已固定的选择

### 2.1 分层呈现观测方法（模拟器 vs 真机边界）

| 观测维度 | 模拟器可证明范围（CI / 回归） | 真机专属门槛（实机阶段签收） | 不可替代边界 |
|---|---|---|---|
| 内容版本与窗口一致 | iOS `UIWindow.drawHierarchy(..., afterScreenUpdates: false)`；Android `TextureView.getBitmap` + `PixelCopy` 双处匹配 `documentGeneration:sceneRevision` | iOS `CAMetalLayer.nextDrawable` 换链纹理读回 + `MTLDrawable.presentedTime`；Android Perfetto `FrameTimeline`（`display_frame_token`）+ 内容版本与输入序号关联 | iOS 模拟器 SDK 无 `MTLDrawable.presentedTime` 回调；`submit()` 与 `pendingFrames=0` 不代表上屏 |
| 输入到可见反馈 | 逻辑协议序列、JS stall 下预览提交计数与最终画布像素差 | iOS `UITouch.timestamp` → 对应内容 `presentedTime`；Android 原始输入事件 → SurfaceFlinger 有效内容显示帧，含采样误差与合并比例 | 触摸到 worklet 回调延迟不等于可见反馈 |
| 冷态与长稳 | B10 模拟器冷启功能与流程回归；20 轮 `CanvasResourceLedger` 逻辑零泄漏检查 | B10 5× 新装/清缓存/升级（区分 App 缓存与系统/驱动缓存）；30 min 混合真机 soak（Android PSS / iOS `phys_footprint` ≤ max(32 MiB, 10%)） | 模拟器内存/驱动缓存无法代表物理 GPU 与原生堆行为 |

### 2.2 四态质量包络（`QualityState`）

| 状态 | 允许行为 | 不可违背的正确性与退出条件 |
|---|---|---|
| `NORMAL` | 按冻结 zoom / DPR 规则使用正常 LOD，完整交付画面与交互 | 正常负载（B02/B03/B06/B11）独立 PASS，不得暗降质量 |
| `PRESSURE` | 停止预取与非可见准备；按声明范围降低图像采样、重效果或动图/媒体刷新率；必要时使用整单元占位 | 外观/命中/端口/route 同版本；不丢作者状态；文本可读与选择语义达标 |
| `SATURATED` | 拒绝开启超容量新编辑/导出，向用户暴露忙状态；保留既有可靠事务、当前手势终止与恢复能力 | 不无限分配、不静默丢最终命令；不以禁用全部输入冒充通过 |
| `RECOVERING` | 带滞回（dwell hysteresis）恢复正常质量、可见单元与预取 | 预备资源就绪后目标 ≤ 1 s 收敛；缺资源时报告阻塞与超时 |

### 2.3 统一资源总账（`CanvasResourceLedger`）与冻结预算

- **总账模型**：由 [resource-ledger.ts](../../packages/react-native/src/resource-ledger.ts) 维护，以 `WeakMap` 弱索引标识资源，按 `kind`（`prepared-scene`/`serialized-payload`/`worklet-capture`/`picture`/`path`/`image`/`raster`/`recording`/`gpu-texture`/`history`/`export`/`native-host`）、`owner` runtime、`stage`（`preparing`/`prepared`/`active`/`pending`/`in-flight`/`retired`）及 `(documentGeneration, surfaceGeneration?, gpuGeneration?)` 登记 lease；同一对象多持有者仅计一次字节，未观测到的底层原生/GPU 字节显式记录为 `null` 而非伪造 0（详见 [resource-lifecycle.md](../architecture/resource-lifecycle.md)）。
- **已冻结关键数值预算**（来源：[release-profile.md](../wp/WP00/P0/release-profile.md)）：
  - Warm 体验阈值：60 Hz 实际呈现 P95 ≤ 16.67 ms / miss ≤ 5% / 输入反馈 P95 ≤ 50 ms；120 Hz（B06）P95 ≤ 8.33 ms / miss ≤ 5% / 输入 ≤ 35 ms；边界设备 P95 ≤ 33.33 ms / miss ≤ 10% / 输入 ≤ 100 ms。
  - Cold B10 阈值（5 次独立重置最大值）：主流设备首次可交互 ≤ 1,000 ms、正常质量 ≤ 2,000 ms、首次效果/字体 ≤ 500 ms；边界设备分别为 2,000 / 4,000 / 1,000 ms。
  - 队列与缓存上限：Document 4 MiB / 10,000 元素 / 1,000 资产 / 深度 32；Transform 会话 8；待确认回执 64；Scene 传输 1 在途 + 1 候选 + 1 延迟（delta ≤ 512 KiB / 10 s，全量 ≤ 64 MiB / 50,000 句柄）；图像解码并发 3 / 解码缓存 64 MiB（B07 压测 16 MiB）/ 编码暂存 32 MiB（B07 96 KiB）；Graphite pending 上限 2；History 64 条 / 8 MiB；Export 单作业 / ≤ 4,096 边长 / ≤ 4,194,304 像素 / ≤ 2,048 节点 / ≤ 32 资产 / 5–15 s 超时；动图并发 4 源 / 8 MiB / 1 MiPx。

## 3. 候选及排除理由

| 候选方案 | 排除理由 |
|---|---|
| 仅以 JS/Worklet `onFrame` 回调间隔与进程单次 RSS 作为性能验收 | 掩盖 GPU backlog、重复提交旧内容及原生堆/纹理滞留，违反 ARC-22 与 §16.3。 |
| 仅保留二元 `thumbnailsFirst` 开关替代 4 态 `QualityState` | 缺少 `SATURATED` 准入拒绝/忙态反馈与 `RECOVERING` 滞回收敛语义，无法通过 B07 与 REV-17。 |
| 在 `CanvasResourceLedger` 中保留强引用列表 | 诊断账本本身会阻止 GC 回收并制造伪泄漏；改为 `WeakMap` 身份映射 + 显式 lease 计数。 |
| 把 `heapprofd` 断连或仅含冷启阶段的 trace 充当长稳归因 | 样本未覆盖挂载与退出周期，按 ARC-22 必须如实记录为覆盖缺失（`BLOCKED`）。 |

## 4. 官方 API 与锁定版本

- **观测与构建**：iOS Metal `MTLDrawable.presentedTime` / UIKit `UITouch.timestamp` / `UIWindow.drawHierarchy`；Android `Perfetto Trace Processor v59.1-1e9c61e98` (`android.surfaceflinger.frametimeline`)、`TextureView.getBitmap`、`PixelCopy`、`dumpsys meminfo`、`heapprofd`；`react-native-skia@3.13.1` 两处诊断补丁。
- **实现模块**：[packages/react-native/src/resource-ledger.ts](../../packages/react-native/src/resource-ledger.ts)、[packages/react-native/src/scene-resource-lifecycle.ts](../../packages/react-native/src/scene-resource-lifecycle.ts)、[packages/react-native/src/canvas-resource-sample.ts](../../packages/react-native/src/canvas-resource-sample.ts)、[packages/react-native/src/sdk-image-quality.ts](../../packages/react-native/src/sdk-image-quality.ts)、[packages/react-native/src/sdk-image-cache.ts](../../packages/react-native/src/sdk-image-cache.ts)、[packages/react-native/src/encoded-image-budget.ts](../../packages/react-native/src/encoded-image-budget.ts)、[packages/react-native/src/render-scheduler.ts](../../packages/react-native/src/render-scheduler.ts)。

## 5. 实验输入

- **MeasurementCoverage 校准**：Android API 36 模拟器 6.5 s `FrameTimeline` 采集、双端窗口场景标记读回、iPhone 18 Pro Metal 换链纹理与 drawable 探针（[measurement-coverage.md](../wp/WP01/P0/measurement-coverage.md)）。
- **H1/H2 内存与 B07 压力**：Android 真机（Redmi 23049RAD8C）B02 4/20 轮、B03 20 轮、B07 增量/全量/丢 ACK 恢复及 30 min 混合 E12 长稳（[h1-acceptance.md](../wp/WP11/P0/h1-acceptance.md)、[h2-transfer-profile.md](../wp/WP11/P0/h2-transfer-profile.md)）。
- **B10 冷态**：Android 模拟器 5× 新装/清缓存/升级；真机进程冷启与首次效果采样（[b10.md](../profiles/b10.md)、[architecture-hardening.md](../releases/architecture-hardening.md)）。

## 6. 原始结果与已验证证据

- **Android B02 20 轮改善**：紧凑传输方案将 4 轮 Native Heap 净增从 E01 基线的 282,964 KiB 降至最终候选 `a2530e4` 的 29,458–33,939 KiB，20 轮净增 40,952 KiB（第 4→20 轮净增 7,013 KiB），画面 0 像素差（[h1-acceptance.md](../wp/WP11/P0/h1-acceptance.md)）。
- **Android B07 恢复**：`a2530e4` 解除压力至提交：增量 278.74–359.71 ms、全量 772.22–830.14 ms（满足 ≤ 1 s 提交诊断门槛）、丢 ACK 300.67–372.92 ms（[h2-transfer-profile.md](../wp/WP11/P0/h2-transfer-profile.md)）。
- **Android E12 30 min 混合长稳（`FAIL`）**：完成 12 轮混合负载（30 分 7.853 秒），Native Heap Alloc 净增 22,523 KiB，但 Total PSS 净增 **123,672 KiB**（超 32,768 KiB 阈值，其中 `Unknown` PSS 净增 79,308 KiB）；B03 20 轮 Native Heap 净增 108,585 KiB、PSS 净增 266,769 KiB（[h1-acceptance.md](../wp/WP11/P0/h1-acceptance.md)）。
- **Stage 1B / 4 双端 Release 模拟器 20 轮资源总账探针**：修复 `sdk-image-cache.ts`、`animated-image-playback.ts`、`sdk-raster-cache.ts`、`scene-resource-lifecycle.ts`、`sdk-scene-prepare.ts`、`graphite-canvas.tsx` 析构/退休泄漏并接入 10 类总账桶（`preparedScene`/`serializedScene`/`decodedImage`/`rasterCache`/`animatedAtlas`/`recording`/`exportSnapshot`/`historyPin`/`nativeHost`/`mediaBuffer`）后，单测 25 轮零泄漏（`resource-lifecycle-soak.test.ts`）与双端 Release 模拟器（iOS 27.0 + Android API 36）20 轮探针均返回 **`PASS · 20 cycles · live=0 · bytes=0 · disposed=80 · leaked=0 · peakLive=6`**。
- **iPhone 18 Pro 呈现**：`MTLDrawable.presentedTime` 在 B01（P95 8.341 ms）、M1 拖拽（P95 8.34 ms，短拖首帧 79.44–96.11 ms）和原位退出（23.16–24.91 ms）已验证；物理机复测因 CoreDevice 4016 连接不可用暂为 `BLOCKED`。

## 7. 失败模式、退路与当前缺口

- **失败与退路**：任何未达到测量分辨率或缺乏真机覆盖的指标一律判 `BLOCKED`；历史实机超预算（`a2530e4` E12 PSS `FAIL`）保留原始记录直至物理机重测关闭。
- **已关闭的代码与模拟器缺口（Stage 1B / 2A / 3B / 4）**：全 10 桶 `CanvasResourceLedger` 接线（含 `GraphiteRecordingTracker`、`RasterCacheLedgerTracker`、图像/动图/场景退休队列与 `video`/`audio` 媒体桶）、显式 4 态 `QualityState`（`NORMAL`/`PRESSURE`/`SATURATED`/`RECOVERING`）及双端模拟器 20 轮零泄漏探针已全部通过。
- **剩余缺口（真机专属项已显式延后）**：在真实硬件上对修复后候选重测 30 min E12 双端长稳（关闭历史 `FAIL`）、`heapprofd`/Metal GPU 归因、B02 60 Hz 性能达标（历史 25 ms）、B10 5× 真机重置矩阵及输入序号与有效内容帧因果关联。

## 8. 影响的 Feature / ARC / REV

- **Feature**：`P0-PERFORMANCE-01`、`P0-PERFORMANCE-02`、`P0-MEDIA-01`、`P1-PERFORMANCE-01`、`P1-MEDIA-01`、`P1-MEDIA-02`
- **ARC**：`ARC-13`、`ARC-15`、`ARC-16`、`ARC-17`、`ARC-21`、`ARC-22`
- **REV**：`REV-06`、`REV-07`、`REV-12`、`REV-13`、`REV-16`、`REV-17`

## 9. 回滚或迁移条件

- 禁止通过缩小 fixture、改写指标定义、降低正常质量或用模拟器替代真机来消除 `FAIL`/`BLOCKED`（§16.1、§17.3）。
- 若调整任一冻结预算或质量阈值，必须通过新 ADR 公开变更原因、影响范围、保留原失败记录并重跑全部受影响 PERF/REV 用例。
