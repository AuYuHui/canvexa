# ADR-01: Skia V3 唯一渲染宿主与 Producer 选择

- **状态**：Accepted（生产路径冻结，Stage 1–4 已在双端 Release 模拟器完成四阶段录制恢复与 `DefaultGpuUnavailableView` 验证；M0 真机准入 Gate 仍为 `BLOCKED`，待补齐真机内容关联与 30 min 实机长稳复测）
- **日期**：2026-12-03
- **规格依据**：实施与验收规范 v1.1 §1.2–1.5、§5.1、§10.1、§11.1–11.5、§18.1–18.2（SHA-256 `44302fc5d765698794c1f27b4934a9962f8feb6172430d2db5be1c2c413f526d`）
- **工程基线**：`e56b2dd` / `734444b`（依赖锁文件见 [compatibility-matrix.md](../compatibility-matrix.md)）
- **Owner**：GPU / Native Rendering Owner
- **关联 Gate**：M0（WP1）、WP17.P0

## 1. 问题与约束

Canvexa 必须选择并冻结**唯一一条** Skia V3 生产渲染主路径与唯一 frame producer 所有权，满足：

1. **Skia V3 Only（ARC-18）**：仅使用 `react-native-skia` V3（Graphite / Dawn，iOS 走 Metal、Android 走 Vulkan 1.1+）；禁止引入 `@shopify/react-native-skia` V2/Ganesh、WebView 或 HTML Canvas 2D 兼容分支。
2. **单生产路径（§1.5、ARC-01、ARC-12）**：正式 SDK 不得保留双生产执行分支（如 `GraphiteView` 与 `Canvas` 自动 fallback），候选对比仅存在于 `apps/benchmark`。
3. **热路径脱离 RN JS（ARC-14）**：已准备的相机平移/缩放、拖拽与连线预览在 RN JS 阻塞（500 ms / 1 s / 8 s）期间仍能持续录制与提交。
4. **有界提交与逐阶段故障恢复（ARC-15、ARC-16、REV-12/13）**：单 view 任意时刻只有一个 producer、最多 1 个打开的 recording；支持 `beginRecording` / `draw` / `finishRecording` / `submit` 四阶段异常隔离及 Surface / GPU 代际重建，且禁止把 `submit()` 返回或 `pendingFrames === 0` 当作物理上屏 ACK。
5. **跨平台合成兼容**：Android backing view 必须兼容与 RN 视图树的层叠合成、像素读回探针及原位文本覆盖层。

## 2. 已固定的选择

1. **唯一生产渲染宿主**：`SkiaGraphiteView`（来自 `react-native-skia@3.13.1`），由 `@canvexa/react-native` 的 [graphite-canvas.tsx](../../packages/react-native/src/graphite-canvas.tsx) 统一持有与管理。
2. **唯一 Frame Producer**：UI Worklet Runtime 作为单一 producer，通过统一帧调度器 [render-scheduler.ts](../../packages/react-native/src/render-scheduler.ts) 与录制包装器 [graphite-recording.ts](../../packages/react-native/src/graphite-recording.ts) 执行三逻辑 Pass（L1 网格/背景 → L2 有序内容与缓存 → L3 交互图形）的按需录制与提交。
3. **Android Backing View**：统一使用 `TextureView`（`SkiaGraphiteView` 在 Android 的非 `SurfaceView` 合成路径），确保与 RN 原生视图/原位 `TextInput` 覆盖层、裁剪边界及 `TextureView.getBitmap` + `PixelCopy` 窗口验证一致。
4. **队列背压上限**：默认 `GRAPHITE_PENDING_LIMIT = 2`（同一时刻至多 1 个打开 recording，当 `pendingFrames >= 2` 时跳帧并在后续回调读取最新 Worklet 状态）；iPhone 120 Hz B06 诊断对照深度 1 与 2 后保留默认深度 2。
5. **GPU 不可用与设备代际切换**：通过 [graphite-device.ts](../../packages/react-native/src/graphite-device.ts) 监听 `Skia.gpu.isAvailable`、`Skia.gpu.foreground` 与设备丢失通知（`useCanvasGpuGeneration`），进入后台立即停发，设备代际变化触发受控重建；GPU 不可用或初始化失败时必须渲染显式非画布错误/文档恢复 UI，绝不静默白屏。

## 3. 候选及排除理由

| 候选方案 | 排除理由 |
|---|---|
| `react-native-skia` V3 `Canvas`（Native Display List + 线程池重放） | 作为同负载对照保留在 `apps/benchmark/src/hosts/canvas-host.tsx`。其执行路径缺少对单次帧录制四阶段（begin/draw/finish/submit）与显式待提交队列背压的直接控制，且在 iPhone B01 五轮回放中出现最大帧间隔 16.669 ms（GraphiteView 为 8.342 ms）。正式包仅冻结单一生产主路径，故不作为生产宿主。 |
| `SkiaGraphiteView` + 独立 Compute/Render Producer 线程 | 当前 UI Worklet producer 在双端模拟器、iPhone 18 Pro M1 拖拽与 B01 120 Hz 回放中均满足录制节奏，引入第二录制线程会增加跨 Runtime 句柄同步与生命周期复杂度。仅当 M0/M2 真机全量负载证明 UI 录制无法满足帧预算时才通过新 ADR 启用。 |
| Android `SurfaceView` backing view | `SurfaceView` 在独立窗口层合成（punch-hole），与 RN 覆盖层/裁剪/滚动及 `FrameTimeline` 窗口归属存在已知限制（Perfetto FrameTimeline 文档明确列出 SurfaceView 覆盖边界），不利于受限原位编辑与统一窗口合成，故排除。 |
| `@shopify/react-native-skia` V2 (Ganesh) / WebView / HTML Canvas 2D | 违反 §1.1、§1.3 与 ARC-18 硬约束；禁止为了 Android 7 或旧 GPU 重新引入第二套图形引擎。 |

## 4. 官方 API 与锁定版本

- **核心渲染包**：`react-native-skia@3.13.1`（上游 tag `13bdf30cb2600d750340c2b6f39d45911377e6e7`，Skia `binaries-158.1.0` / `m158a`，Dawn `1716e88cc9e58398fab5d4473f7f2e858667b677`，含 3 个官方 Dawn patches：`metal-platforms.patch`、`metal-suspend-submissions-in-background.patch`、`vulkan-fifo-three-images-android.patch`）。
- **已核对公开/原生接口**：`SkiaGraphiteView`、`SkGraphiteContext`（`width`/`height`/`pendingFrames`/`beginRecording`/`finishRecording`/`submit`）、`JsiSkGraphiteRecording.dispose()`、`Skia.gpu.isAvailable` / `foreground` / `lost`、`RNSkGraphiteTarget`、`presentRecordings`。注意已核实 JSI `submit()` 返回 `void`，旧 GPU 代际或旧窗口尺寸导致的丢弃仍会被底层计入 `done`，因此应用层严禁把 `pendingFrames === 0` 当作内容呈现 ACK（见 [measurement-coverage.md](../wp/WP01/P0/measurement-coverage.md)）。
- **锁定工具链**：Expo 58.1.0、RN 0.88.1、React 19.3.0、Reanimated 4.7.1、Worklets 0.13.0、Gesture Handler 3.3.0；iOS deployment target 16.4+（Metal）；Android minSdk 26 / targetSdk 36 / compileSdk 37 / Vulkan 1.1 required（详见 [compatibility-matrix.md](../compatibility-matrix.md)）。
- **本地补丁**：仅限两处观测诊断补丁（连接 iOS 窗口层与换链纹理探针），源码审计见 [WP00 acceptance.md](../wp/WP00/P0/acceptance.md)。

## 5. 实验输入

- **M0 双宿主 A/B**：Mixed scene（100 裁剪卡片、100 本地小图、200 行中英文本、1 动态贝塞尔边、1 原位编辑入口，seed `20261202`）与 Dense text（160 卡片、320 行文本），640×560 逻辑坐标，25 s 回放（5 s 预热 + 20 s 采样），见 [m0.md](../profiles/m0.md)。
- **B01 Basic**：100 图元（40 矩形、30 文本、30 本地图片）+ 4 连线，固定 25 s 相机路径，见 [b01.md](../profiles/b01.md)。
- **B02 / B06 矢量负载**：B02 10,000 元素（1,000 可见）/ B06 1,000 元素（100 可见），深度 1 vs 2 对照，见 [release-profile.md](../wp/WP00/P0/release-profile.md)。
- **四阶段录制故障注入**：`beginRecording`、`draw`、`finishRecording`、`submit` 边界异常后隔离 producer 并显式 Remount，见 [WP01 acceptance.md](../wp/WP01/P0/acceptance.md)。

## 6. 原始结果与已验证证据

| 验证项 | 环境 | 观测结果 | 证据来源 |
|---|---|---|---|
| Mixed scene 同姿态 A/B | iOS 27.0 / Android API 36 Release 模拟器 | GraphiteView 与 Canvas 截图差异均 0 像素；双端手势、原位草稿、JS 500 ms 阻塞与回放通过 | [WP01 acceptance.md](../wp/WP01/P0/acceptance.md) |
| B01 双宿主 120 Hz 对照（iOS 真机） | iPhone 18 Pro · iOS 27.2.1 · Metal · 120 Hz（交替 5 轮） | GraphiteView：11,984 呈现，合并 P50/P95/P99 = 8.335/8.341/8.342 ms，最大 8.342 ms；Canvas：11,983 呈现，P95 = 8.341 ms，最大 16.669 ms；热态全程 nominal | [b01.md](../profiles/b01.md) · [ios-device-b01-replay.json](../wp/WP01/P0/evidence/ios-device-b01-replay.json) |
| B01 双宿主 120 Hz 对照（Android 真机） | Redmi 23049RAD8C · Android 15/API 35 · Adreno 725 · 120 Hz | 初始画布 0 RGB 差异；SurfaceFlinger 显示间隔 P95/最大：GraphiteView 8.384/8.610 ms（2,391 帧），Canvas 8.385/8.516 ms（2,392 帧） | [b01.md](../profiles/b01.md) · [android-device-b01-replay.json](../wp/WP01/P0/evidence/android-device-b01-replay.json) |
| B06 深度 1 vs 2 对照（真机） | iPhone 18 Pro & Redmi 23049RAD8C | iPhone 深度 1/2 P95 均 8.340–8.341 ms；Android P95 8.374–8.378 ms；保留默认深度 2 | [architecture-hardening.md](../releases/architecture-hardening.md) |
| 四阶段录制故障恢复 | iOS 27.0 模拟器、Android API 36 模拟器 & API 35 真机 | 4 检查点（`beginRecording`/`draw`/`finishRecording`/`submit`）均在双端完成隔离与显式 `remount` 恢复；Android Surface 代际 `0→4` 且 0 RGB 像素差；iOS 27.0 模拟器四阶段均 `Surface remounted` 且 0 崩溃 | [WP01 acceptance.md](../wp/WP01/P0/acceptance.md) · [android-device-recording-recovery.json](../wp/WP01/P0/evidence/android-device-recording-recovery.json) |
| GPU 不可用 / 设备丢失非画布退路 | iOS 27.0 & Android API 36 Release 模拟器 + 单测 | `DefaultGpuUnavailableView` 在 `unavailable` / `device-lost` 态渲染明确错误与 `Retry Renderer` / `Open Document Data` / `Export Recovery Copy`，`GraphiteCanvas` 永不返回空白 `null` | `packages/react-native/test/gpu-fallback.test.ts` · Stage 4 双端模拟器探针 |
| M1 8 s JS 阻塞拖拽 | iOS/Android 模拟器 & iPhone 18 Pro 真机 | 模拟器阻塞期提交 70/77 帧，恢复后 1 次提交且 0 像素差；iPhone 阻塞 8,001–8,002 ms 期间提交 328/848 帧，恢复后按序提交 | [m1.md](../profiles/m1.md) |

## 7. 失败模式、退路与当前缺口

- **录制边界异常**：任意阶段失败立即标记当前 producer 隔离停发，释放可控本地 recording 引用（`submit` 不确定失败由 `GraphiteRecordingTracker` 跟踪且在 GPU 存活期不提前销毁，仅在 GPU 替换时释放），通过递增 `surfaceGeneration` 显式重建宿主恢复。
- **GPU 不可用 / 驱动丢失（Stage 1B 已落地，Stage 4 双端模拟器已验证）**：`!Skia.gpu.isAvailable`、`gpu.lost` 或活动代际致命故障时渲染 `renderGpuUnavailable` 或内置 `DefaultGpuUnavailableView`（含重试与文档访问/导出恢复入口），`gpuGeneration` 推进后自动恢复。
- **剩余未关闭缺口（真机专属项已显式延后，M0 保持 `BLOCKED`）**：
  1. **真机呈现与 60 Hz 性能**：B02 历史真机 P95 为 25.004–25.063 ms（超 60 Hz 的 16.67 ms 预算），待补齐 60 Hz/边界机型与内容 `sceneRevision` / 输入序号因果关联。
  2. **真机 30 min 长稳复测**：Stage 1B 已修复图像/动图/栅格/场景释放泄漏并在双端模拟器通过 20 轮 `CanvasResourceLedger` 零泄漏探针（`live=0/bytes=0/leaked=0`），但历史 Android `a2530e4` 30 min E12 PSS +123,672 KiB（`FAIL`）仍需在真实硬件上复测关闭。
  3. **真机四阶段恢复与驱动丢失**：iOS 真机四阶段恢复及真实硬件 `Skia.gpu.lost` / 不支持 GPU 设备验证待真机阶段执行。

## 8. 影响的 Feature / ARC / REV

- **Feature**：`P0-PERFORMANCE-01`、`P0-PERFORMANCE-02`、`P0-CAMERA-01`、`P0-NATIVE-01`、`P1-PERFORMANCE-01`、`P2-COMPOSITION-01`
- **ARC**：`ARC-01`、`ARC-11`、`ARC-12`、`ARC-14`、`ARC-15`、`ARC-16`、`ARC-17`、`ARC-18`
- **REV**：`REV-08`、`REV-12`、`REV-13`

## 9. 回滚或迁移条件

仅在满足以下条件之一时通过新 ADR 调整本决策，并同步重跑 M0/WP1 全套对比与受影响 ARC 回归：
1. 在修复 H1 泄漏与帧调度优化后，双端目标真机在 B02/B06/B11 负载下仍证实 UI Worklet 同步录制时长不可避免地突破可用帧预算 → 评估迁移至 `SkiaGraphiteView` + 单一独立 producer 线程。
2. 锁定版本以上的 `react-native-skia` 移除或破坏 `SkiaGraphiteView` 录制接口，且无等价修复补丁 → 在独立对比通过后重新冻结唯一宿主。
3. 任何时候不得以回退 V2/Ganesh 或在生产包保留双执行路径作为迁移方案。
