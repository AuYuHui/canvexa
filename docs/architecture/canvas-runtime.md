# Canvas Runtime 架构与公开接口

依据规范 v1.1 §3.1、§5、§7、§10、§11、§12 和 §13.1。H3 公共 SDK 架构收敛已完成代码落地与双端 Release 模拟器闭环（[ADR-08](../adr/ADR-08.md)）；物理真机独立 Consumer 终验（E09 / M1 / REV-18）显式延后，因此 H3 总体 Gate 保持 `BLOCKED (code & simulator DONE; real-device pending)`。[H0–H5 台账](../../.planning/canvexa-milestones/hardening.md)

## 模块职责与当前落点

| 模块 | 当前职责与代码落点 |
|---|---|
| `CanvasEngine` | RN Runtime 唯一可写 Document、Registry、History、事务、`ElementHandle`、`AssetPinLedger` 与 revision；提供 `defineElement`、`engine.use(plugin)`、`nodeTypes`/`edgeTypes` 与场景订阅。[引擎](../../packages/core/src/engine.ts) · [元素定义](../../packages/core/src/define-element.ts) · [插件契约](../../packages/core/src/plugin.ts) |
| `CanvasRuntime` & `CanvasProvider` | 绑定单个 `CanvasEngine` 与视口状态，集中持有命令分发、局部订阅快照、背景网格注册、工具栏/选区摘要与 10 桶 `CanvasResourceLedger`；卸载时释放视口内部绑定，不回收调用方持有的 `CanvasEngine`。[Runtime](../../packages/react-native/src/canvas-runtime.ts) · [Provider](../../packages/react-native/src/canvas-provider.tsx) |
| 公开 Hooks（9 项） | `useCanvas`、`useCommand`、`useElement`、`useElementProperty`、`useElementConnections`、`useSelection`、`useConnectionState`、`useViewport`、`useHistory`；由 `@canvexa/react-native` 根入口统一导出。[Hooks](../../packages/react-native/src/hooks.ts) · [公开导出](../../packages/react-native/src/index.ts) |
| 公开 `CanvasView` | `<CanvasView engine={engine}>` 作为统一生产入口，内部驱动 `SceneHandoff`、UI Worklet 相机与手势仲裁（含多选/框选/变换/吸附/连线重接/iOS 第二指接管）、`<Background />` L1 无限网格、受限原位 `TextInput` Host（`enableInPlaceEditing`）、`CanvasSemantics`（`showSemantics`）与 `DefaultGpuUnavailableView`；同时保留受控帧模式供自定义宿主复用。[CanvasView](../../packages/react-native/src/canvas-view.tsx) · [背景网格](../../packages/react-native/src/canvas-background.tsx) · [原位编辑器](../../packages/react-native/src/native-inplace-editor.tsx) · [语义桥](../../packages/react-native/src/canvas-semantics.tsx) |
| 独立 Consumer | `examples/react-native-consumer` 已完全收敛至 `<CanvasProvider>` + `<CanvasView engine={engine}>` + 全部 9 个 Hooks + Context 联动 `Controls`/`CanvasToolbar`/`SelectionToolbar`/`CanvasPortal` + `engine.use(exampleCardPlugin)`，删减 982 净行重复胶水、0 私有导入，双端 `.tgz` Expo Hermes 构建通过。[独立 Consumer](../../examples/react-native-consumer/src/consumer-app.tsx) |
| Benchmark 宿主 | `apps/benchmark` 保留固定负载 fixtures、Stage 4 故障注入探针、原生呈现采样与压力触发；网格、语义焦点/键盘与原位文本编辑器已收敛委托至公开 SDK，渲染层继续与 SDK `GraphiteCanvas` 共用三层 `render-scheduler` 帧准入与画序。[Benchmark 宿主](../../apps/benchmark/src/hosts/graphite-host.tsx) · [SDK 宿主](../../packages/react-native/src/graphite-canvas.tsx) · [调度器](../../packages/react-native/src/render-scheduler.ts) |

## 公开接口语义

- **`useCanvas` / `useCommand`**：返回稳定的 Runtime 控制接口与统一命令入口，Widget、触摸、键盘和程序化动作均走同一命令管线，经 `CanvasEngine` 事务与 Receipt / `SceneStamp` 原子消账。
- **`useElement` / `useElementProperty` / `useElementConnections`**：订阅权威引擎的局部投影、单字段或端口关联连线；元素标识与 `documentGeneration` 共同决定选中和连接归属，切换文档必须通过 `replaceDocument` 递增 `documentGeneration`。
- **`useSelection` / `useConnectionState` / `useViewport` / `useHistory`**：分别向 React 发布窄范围选区、连线交互状态、合并后的相机摘要与历史状态；逐帧手势姿态与指针序列仍留在 UI Worklet Runtime，不触发逐帧 React 重渲染。
- **Context 联动 Widgets**：`Controls` / `CanvasControls`、`CanvasToolbar`、`SelectionToolbar` / `CanvasSelectionToolbar`、`CanvasPortal`、`CanvasMiniMap`、`CanvasScrollbars`、`CanvasInspector` 与 `<Background variant="dots|lines|none" />` 默认消费 `CanvasProvider` 上下文，同时兼容显式 props 覆盖。
- **受控帧兼容入口**：`CanvasView` 仍支持传入派生帧与自定义回调，供 Benchmark 与高级宿主直接复用单次采样的 pose、准备单元、输入序列与 `SceneStamp`，过期版本拒收或走有界补发。

## 发布、原位与资源边界

- **执行域划分**：作者侧写入在 RN Runtime 完成；UI Worklet 持有已校验的 `SceneStamp`、准备单元（`ReadyPresentationUnit`）、相机、手势预览与选区；Decode / Raster 在受控异步通道执行。新建 producer 须匹配当前 `surfaceGeneration` / `gpuGeneration`，旧回调与旧路由按代际过滤。
- **原位编辑与降级**：`NativeInPlaceTextEditor` 受 `IN_PLACE_HOST_BUDGET`（≤1）与静态相机资格约束，支持 `DEFERRED_COMPOSITION`、焦点/准备超时与 `EditSession` 草稿恢复，超限时回退显式 `screen` 模式。
- **统一资源账本**：每个 `CanvasRuntime` 持有 10 桶 `CanvasResourceLedger`，协同 `SceneResourceLifecycle`、`GraphiteRecordingTracker`、`CanvasRasterCache`、`CanvasFontRegistry`、`AssetPinLedger` 与音视频/动图播放器追踪 `preparing`/`prepared`/`active`/`pending`/`in-flight`/`retired` 全阶段 lease。详细契约见 [画布资源持有与退休](resource-lifecycle.md)。

## 迁移完成度与真机待验

1. **已完成（代码 + 双端 Release 模拟器）**：`SceneHandoff` 队列与乱序/迟到/补发回归、统一相机与触摸仲裁（含 iOS 第二指接管与 340-worklet 作用域零未绑定全局审计）、`<CanvasView engine={engine}>` + `CanvasProvider` + 9 Hooks 生产入口收敛、独立 Consumer 0 私有导入与双端 `.tgz` Expo Hermes 打包，以及 Benchmark 网格/语义/原位编辑器向 SDK 的委托迁移（93 文件 / 426 项 Vitest 用例 + 4 项 Python 测试全绿）。
2. **待物理真机签收（H4 / WP17.P0）**：在物理机型矩阵上用同一签名 Release 独立 Consumer 复验 E09 / M1 / REV-18、B05 物理 IME 与逐帧覆盖连续性、B02/B06 因果呈现及 30 min 物理长稳。
