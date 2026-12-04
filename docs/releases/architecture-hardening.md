# 架构收敛与生产强化

实施依据为规格 v1.1 §10、§11、§13、§16 和 §17。仓库里程碑记录固定的规格 SHA-256 为 44302fc5d765698794c1f27b4934a9962f8feb6172430d2db5be1c2c413f526d。[里程碑记录](../../.planning/canvexa-milestones/task_plan.md) · [设备及预算](../wp/WP00/P0/release-profile.md)

## 三层 Render Scheduler

Graphite 的 SDK 宿主与 Benchmark 使用同一个帧决策入口。规划包含相机、尺寸、像素比例、场景版本和三层失效条件；提交前按原生待录制队列做准入。待提交帧被限流时，后续回调继续读取最新 Worklet 状态。上一次成功调用录制和提交的规划保留用于失效比较。调度记录的提交状态和原生探针观测的呈现状态各有证据。[调度](../../packages/react-native/src/render-scheduler.ts) · [SDK 宿主](../../packages/react-native/src/graphite-canvas.tsx) · [Benchmark 宿主](../../apps/benchmark/src/hosts/graphite-host.tsx)

- L1 画背景和网格，相机与样式变更影响失效。网格使用设备像素对齐的程序化绘制。
- L2 消费已准备场景、视口索引、LOD、局部 Picture、图像和 Raster。变化的相机和预览共用同一个 Worklet 采样。局部端口及文字选区仍在对应裁剪及合成范围内执行。
- L3 绘制顶层交互标记、选框、吸附线、绘制草稿和控制点。屏幕标尺在世界变换恢复后绘制。Graphite 每帧录制仍按组合顺序重放三层。[场景绘制](../../packages/react-native/src/sdk-scene-draw.ts)

候选实现已把帧节流和失效集中到共享实现。全量投影传输预算、原生合成依赖的去重闭包和设备资源引用仍有缺口。单个帧规划的成功提交不能关闭这些门槛。[场景交接](../profiles/projection-pressure.md) · [真机测量覆盖](../wp/WP01/P0/measurement-coverage.md)

## CanvasView

公开包 `@canvexa/react-native` 提供接受现有 `CanvasEngine` 的 `<CanvasView engine={engine}>` 与 `<CanvasProvider>`（含全部 9 个 §13.1 Hooks）。它订阅已发布 Scene，通过 `SceneHandoff` 合并准备请求，并在同一视口内提供 UI Worklet 相机平移/缩放、多选/框选/变换/吸附、连线重接、`<Background />` L1 网格、受限原位 `TextInput` Host（`enableInPlaceEditing`）、`CanvasSemantics`（`showSemantics`）与 `DefaultGpuUnavailableView` 退路；同时保留受控帧入口供 Benchmark 探针和自定义宿主复用。[公开导出](../../packages/react-native/src/index.ts) · [CanvasView](../../packages/react-native/src/canvas-view.tsx) · [独立 Consumer](../../examples/react-native-consumer/src/consumer-app.tsx) · [ADR-08](../adr/ADR-08.md)

Stage 3A/4 已将独立 Consumer 收敛至 `<CanvasProvider>` + `<CanvasView engine={engine}>` + 9 Hooks（删减 982 净行重复胶水、0 私有导入），Benchmark 的网格、语义与原位编辑器亦已委托至公开 SDK，双端 Release 模拟器与 `.tgz` Expo Hermes 打包均已通过。物理真机独立 Consumer 终验与真实 IME 逐帧覆盖延后至实机阶段。[原位能力](../profiles/b05.md) · [语义](../profiles/canvas-semantics.md)

## GPU 生命周期与资源计量

Graphite producer 进入后台时依据 Skia 的原生状态停发。已捕获设备身份和当前原生设备不一致时停发，Skia 设备更换通知触发新的 producer；GPU 不可用或不可恢复时切换至 `DefaultGpuUnavailableView` 非画布退路 UI。故障注入路径继续隔离不确定提交，失败 producer 停止后由新宿主接手，iOS 27.0 与 Android API 36 双端模拟器四阶段录制恢复已全部通过。[设备识别](../../packages/react-native/src/graphite-device.ts) · [录制错误路径](../../packages/react-native/src/graphite-recording.ts)

| 资源桶 / 领域 | Stage 1–4 代码与模拟器已闭环 | 仍待物理真机观测的缺口 |
|---|---|---|
| 原生 Graphite 录制与队列 (`recording`) | 单 producer、默认待处理阈值 2、`GraphiteRecordingTracker` 入账、四阶段异常隔离与双端模拟器恢复、`DefaultGpuUnavailableView` | 真实驱动 `gpu.lost`、不支持硬件与 GPU 队列底层完成时点 |
| 静态图像与栅格 (`decodedImage` / `rasterCache`) | 编码暂存与解码位图分账、修复已发布图像逐出泄漏、`CanvasRasterCache` 按代际淘汰并入账、显式 4 态 `QualityState` | 物理驱动纹理池驻留、`heapprofd` 原生堆析构与 30 min 长稳重测 |
| 动图与原生媒体 (`animatedAtlas` / `mediaBuffer`) | GIF/动态 WebP 修复帧退休泄漏并入账；`@canvexa/react-native/video` 与 `/audio` 接入总账与可选子路径隔离 | 真机硬件解码器缓冲、长时播放与纹理物理占用 |
| 场景、导出、历史与原生宿主 (`preparedScene` / `serializedScene` / `exportSnapshot` / `historyPin` / `nativeHost`) | 10 桶全链路 `CanvasResourceLedger` 接线、History/Export 共享 `AssetPinLedger`、`CanvasFontRegistry` 与原位宿主入账、双端模拟器 20 轮零泄漏（`live=0/bytes=0/leaked=0`） | Picture/JSI/原生视图物理字节与大文档离屏导出真机内存峰值 |

[资源生命周期契约](../architecture/resource-lifecycle.md) · [SDK 资源采样](../../packages/react-native/src/canvas-resource-sample.ts) · [资源过程预算](../wp/WP00/P0/release-profile.md) · [导出](../profiles/export.md)

## 真机性能与长稳

| 验收项 | 已观测结果 | 判定 |
|---|---|---|
| B02 标准负载 | iPhone 5 轮 Metal drawable P95 均为 25.004 ms。Android 3 轮具备回放时钟关联的窗口样本 P95 为 25.050–25.063 ms。iPhone 纯填色矩形直绘对照的 P95 仍为 25.004 ms，呈现帧数下降，已撤回 | 观测超过 60 Hz 的 16.67 ms 预算。仍需按目标档采集关联有效内容与输入序列的样本 |
| B03 图像负载 | Android panning 采样区间内 100 张图像就绪。重复样本记录约 308–313 次提交与 275–281 次背压跳过 | 已测 CPU 提交及缓存状态。真实纹理呈现和长期驻留待验 |
| B06 高刷负载 | iPhone 深度 1 和 2 各 5 轮，drawable P95 为 8.340–8.341 ms。Android 5 轮应用窗口关联到 SurfaceFlinger 显示，P95 为 8.374–8.378 ms。保留默认深度 2 | 待校准目标 slot 重复/漏帧、有效内容身份和输入时序 |
| B07 压力与恢复 | 普通压力轮的旧实现走全量快照，估算 11,421,991 字节，解除压力至 Graphite 提交 2,497 ms。新实现同基线重发 292,961 字节增量，普通压力与丢确认轮分别为 390、388 ms。刻意走全量恢复的一轮为 2,423 ms | 增量轮低于 1 秒提交诊断目标。全量仍超时，呈现关联仍待测 |
| Android 30 分钟长稳 | 混合循环约 12 分钟时 B03 未能就绪，PSS 从 196,255 KiB 增至 1,411,906 KiB。Native Heap 从 37,084 KiB 增至 934,652 KiB。显式退役、释放队列并复测后，四次无图 B02 和图像 B03 挂载／退出仍有明显增长 | FAIL。需要定位原生堆分配及退休路径 |

[实际帧采样与直绘对照](../wp/WP01/P0/evidence/architecture-hardening-vector.json) · [原始呈现序列](../wp/WP01/P0/evidence/architecture-hardening-presentations.jsonl.gz) · [内存与压力恢复](../wp/WP01/P0/evidence/architecture-hardening-resources.json)

## B05 原位交接

Android 真机验证竞争点按保留 Card 01 焦点、取消保留 Revision 1、重开 Card 02 后系统键盘产生文本变化，经 Enter 途径提交一次并重载保留 Revision 2。同一 routeEpoch 的窗口和 TextureView 读回后才卸载覆盖。iPhone 诊断记录目标场景 1:3、文档 Revision 2 和对应 drawable 的实际呈现，再记录同一路由覆盖卸载。仍缺双端连续逐帧覆盖和真机 IME 矩阵。[B05 口径](../profiles/b05.md) · [双端真机交接](../wp/WP01/P0/evidence/architecture-hardening-handoff.json)

## B10 冷态与首次效果

Android 进程冷启 5 次，加载到正常画面 284–339 ms，首次条纹效果到窗口验证 109–112 ms。iPhone 在进程冷启后自动请求首次效果 5 次，实际 drawable 观察为 76–272 ms。Android 的交互样本包含探针轮询后安排点按的等待，iPhone 的自动效果用例没有真实指针输入。Android 隔离测试包另完成 1 次新装与 2 次保留安装身份的 2→3 升级，均观察到首次效果。后续默认 ADB 安装被 Android Package Manager 取消，清缓存命令未返回成功回执。B10 的完整真机重置矩阵仍缺样本。[B10 口径](../profiles/b10.md) · [双端真机进程冷启采样](../wp/WP01/P0/evidence/architecture-hardening-cold.json)

## 里程碑签收

H1–H2 早期真机基线 `a2530e4` 保留完整场景和三层 Graphite 路径：Android B02 四轮静置 Native Heap Alloc 净增 29,458 KiB；Android B07 全量提交诊断 772–830 ms 并读回目标 stamp；Android 同进程混合负载 30 分钟最终 PSS 净增 123,672 KiB（H1-02 历史记录为 `FAIL`），iOS 真机运行与双端首个有效实际呈现保持 `BLOCKED`。[场景交接](../architecture/scene-handoff.md) · [资源契约](../architecture/resource-lifecycle.md) · [H1 验收](../wp/WP11/P0/h1-acceptance.md) · [B07 分段记录](../wp/WP11/P0/h2-transfer-profile.md)

**Stage 1–4 架构收敛与双端模拟器验证（2026-12-04）**：
- **代码与契约闭环**：补齐 `@canvexa/core`（`defineElement`、`engine.use`、`ElementHandle`、`nodeTypes`/`edgeTypes`、多目标仿射链、Native 原位资格、`EditSession` 草稿恢复/`DEFERRED_COMPOSITION`、`exportPolicy`/`AssetPinLedger`、`ReadyPresentationUnit`）与 `@canvexa/react-native`（`CanvasProvider`、9 个 §13.1 Hooks、全功能 `<CanvasView engine={engine}>`、`<Background />`、公开受限原位 `TextInput` Host、`CanvasSemantics`、10 桶全接线 `CanvasResourceLedger` 与泄漏修复、`DefaultGpuUnavailableView`、Floating Origin ±1M、显式 4 态 `QualityState`、P1 位图遮罩/组隔离、`CanvasFontRegistry`、iOS 第二指接管与动画打断恢复）。独立 Consumer 删减 982 净行重复胶水（0 私有导入），Benchmark 网格/语义/原位编辑器收敛至 SDK。
- **自动化全绿**：`pnpm lint`（0 warning/0 error，含 1000 行门禁）、`pnpm typecheck`、`pnpm test`（**93/93 文件、426/426 Vitest 用例 PASS**）、4/4 Python 测试及 **340-worklet Babel 作用域审计（0 未绑定全局）**全部通过；打包消费端 iOS（1,500 模块）与 Android（1,499 模块）`expo export` 均通过。
- **双端 Release 模拟器全绿（iOS 27.0 iPhone 18 Pro Max + Android API 36 `emulator-5554`）**：iOS/Android 四阶段 Graphite 录制故障恢复、20 轮 `CanvasResourceLedger` 探针（`live=0 · bytes=0 · disposed=80 · leaked=0 · peakLive=6`）、`DefaultGpuUnavailableView`、P1 位图遮罩/组隔离/PNG 导出（`568×440`）、`±1,000,000` Floating Origin（`32×`/`1/64×`）、收敛后 M1 SDK + 原位 `TextInput` + 语义抽屉 + 网格与 B05 全部 0 崩溃通过。
- **诚实 Gate 判定**：代码与模拟器缺口已清零，但因部分物理真机专属门槛（Android 30 min E12 长稳重测、B10 Android 真机 5× 完整冷启矩阵、独立 Consumer Android 真机 USB 安装确认、物理 IME/外设/读屏/真实驱动丢失及 WP17 传递许可审计）仍待补齐，**M0 / M1 / M2 / M3 总体 Gate 均保持 `BLOCKED`**（0 `PASS`）。[ADR-01..08](../adr/ADR-01.md) · [功能矩阵](../feature-parity-matrix.md) · [Review 追踪](../review-traceability.md)

**双端物理真机实测与前后对照（2026-12-04，iPhone 18 Pro iOS 27.2.1 Metal + Redmi `23049RAD8C` Android 15 / API 35 Adreno 725 Vulkan）**：
- **iOS 真机全量探针与 B02 120 Hz 突破**：基线 `8dfb5f7` 通过 M1 Drawable（`24.37 ms`）、M1/B05 原位交接（`dpError = 0.1458 dp`、`editorRetired = true`）、B10 × 5 冷启（正常画面 `485–512 ms`、首次效果 `78–104 ms`）、B01 双宿主与 B06 5 轮 120 Hz（`p95 = 8.341 ms`）及独立 `.tgz` `CanvexaConsumer`（0 私有导入、真机启动与 1206×2622 截屏通过）。针对基线暴露的 B02 Standard `p95 = 25.004 ms`（40 Hz，5 轮 `over25Ms = 940`），落地空间网格静态 `SkPicture` 合批、`queryViewIndex` 视口缓存与零分配绘制热循环后，同机 5 轮复测 **B02 合并 `p95` 降至 `8.339 ms`、`p99 = 8.340 ms`、`max = 12.502 ms`、`over25Ms = 0`**（全面锁稳 120 Hz），且 B05 回归 9 事件全通过。
- **Android 真机 Stage 4 与 H1–H2 补丁隔离 + 30 min E12 正式 PASS（2026-12-04）**：完成 H1-03A/B/C/D 全面审计与实测收敛：移除 `saxes@6.0.0.patch` 与 `react-native-worklets@*.patch`（升级至未打补丁的官方 `worklets@0.14.1` + `reanimated@4.8.0`，含 PR `#10854` 修复），仅保留 `patches/react-native-skia@3.13.1.patch`（66 行生产资源修复 + 147 行 Benchmark iOS 弱符号探针），并收敛 `GraphiteCanvas` 活跃视图引用计数、`SceneResourceLifecycle` 增量/延迟退休、`NativeInPlaceTextEditor` 真实呈现屏障与静态合批特效/跨格/增量修复，同时清除正常卸载路径中全部 `__workletsCollectGarbage()` 主动 GC 调用。Redmi `23049RAD8C` 真机通过 A/B/C/D 2×2 隔离、B02/B03 20 轮、B11 10× 零增长、B07 全量恢复 **`333.43 ms`**、B02/B06 SurfaceFlinger FrameTimeline（B02 `p95 = 8.436 ms / jank = 0`、B06 `p95 = 8.425 ms / 0.00% miss`），以及 **Candidate C（零 Worklets 补丁、零主动 GC）31.00 min E12 混合长稳 `PASS`（PID `19352`，暖态 PSS `+15,188 KiB ≤ 32,768 KiB`，Lap 2→9 `−5,154 KiB`）**，正式关闭历史 Android E12 `FAIL`；同轮 iPhone 18 Pro 复测 B02 5×（`p95 = 8.340–8.341 ms`）、B06 p1/p2（`p95 = 8.340–8.341 ms`）、B10 5×（`488–511 ms` / 首次效果 `78–93 ms`）、B05 9 事件交接（`0.1458 dp`）全通过。独立 `.tgz` Consumer（0 补丁、0 私有导入）已通过 iOS 真机与 Android 模拟器端到端运行，仅剩 Android 真机首次安装 USB 安全确认（`INSTALL_FAILED_USER_RESTRICTED`）、iOS 30 min E12、profileable `heapprofd`、物理 IME/读屏与 WP17 传递许可待闭环。[补丁审计](../wp/WP11/P0/patch-audit.md) · [H1–H2 实测汇总](../wp/WP11/P0/evidence/h1-h2-patch-audit-evidence.json) · [修复后对照原件](../wp/WP01/P0/evidence/stage4-device-after-fix.json)

## 代码行数

三个超限源码已沿场景准备、绘制、查询、消息交接、作者命令与手势职责拆分。1000 行检查加入工作区 lint 和现有 CI，覆盖非忽略的项目文本文件。工具生成的依赖锁与既有验收原始记录保留原序列化和哈希。[行数检查](../../scripts/check-file-length.mjs) · [CI](../../.github/workflows/ci.yml)

## 功能对标

对标覆盖规格 P0 的 15 个 FUNC 组和全部 18 个 P1 发布条目。[Leafer 与 xyflow 功能审计](leafer-xyflow-audit.md)
