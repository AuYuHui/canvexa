# ADR-08: 公共 SDK 架构收敛（CanvasView + CanvasProvider + 9 Hooks + 统一 Runtime）

- **状态**：Accepted（Stage 1–4 已完成 H3 代码与双端 Release 模拟器收敛：统一 `CanvasRuntime`、`CanvasProvider`、全部 9 个 §13.1 Hooks、全功能 `<CanvasView engine={engine}>`、独立消费端减重 −982 行及 Benchmark 委托迁移均已验证通过；H3 最终发布签收待物理真机复验）
- **日期**：2026-12-03
- **规格依据**：实施与验收规范 v1.1 §1.5、§3.1、§11.1、§13.1–13.4、§14.3、§18.1–18.2
- **工程基线**：`3efac1b6` / `734444b`（接口草案见 [canvas-runtime.md](../architecture/canvas-runtime.md)）
- **Owner**：Public SDK & React Native Runtime Owner
- **关联 Gate**：M1、M2（WP10 / WP16 / WP17.P0）、M3（WP16.P1）

## 1. 问题与约束

在完成早期引擎内核与双宿主验证后，仓库存在明显的代码分裂，直接违背 §13.1、§13.4、ARC-01、ARC-05、ARC-12 与 REV-18 的“外部应用仅通过公开 SDK 零私有胶水运行”原则：

1. **生产交互滞留在 `apps/benchmark`**：完整手势编排、多选/框选/吸附/重接、原位 `TextInput` 编辑器（`sdk-text-editor.tsx`）、L1 无限网格（`sdk-grid.ts`）、无障碍语义桥接与键盘导航（`sdk-semantics*.tsx` + 原生模块 `canvas-accessibility`）以及重复的 `GraphiteHost`（`hosts/graphite-host.tsx`）仍位于 `apps/benchmark`，未收敛进 `@canvexa/react-native`。
2. **公开 `CanvasView` 能力残缺**：当前 [packages/react-native/src/canvas-view.tsx](../../packages/react-native/src/canvas-view.tsx) 的 `<CanvasView engine={engine}>` 仅支持平移、缩放与单点选择（硬编码 `dragActive: false`、`reconnect: null`）。独立消费端 [examples/react-native-consumer](../../examples/react-native-consumer/src/use-consumer-canvas.ts) 被迫绕过 `engine` 模式编写 ~1,200 行自定义帧/手势胶水代码。
3. **缺少 §13.1 声明的公开开发者 API**：`@canvexa/core` 缺少 `defineElement()`、`engine.use(plugin)`、Leafer 风格命令式句柄（`get`/`set`/`add`/`remove`/`find`/`group`/`ungroup`）及 `nodeTypes`/`edgeTypes` 注册糖；`@canvexa/react-native` 缺少 `CanvasProvider`、`<Background variant="dots" | "lines" />` 与全部 9 个细粒度订阅 Hooks；`video.tsx`/`audio.tsx` 亦未从根入口导出。
4. **渲染性能红线**：React Context 与 Hooks 严禁因相机或拖拽逐帧变化导致整棵 React 子树全量重渲染，高频姿态与指针序列必须保留在 UI Worklet Runtime。

## 2. 已固定的选择

### 2.1 单一公共入口：`CanvasProvider` + 统一 `CanvasRuntime` + `<CanvasView engine={engine}>`

- **`CanvasView engine={engine}` 作为唯一生产视口入口**：负责单个挂载视口、唯一 `SkiaGraphiteView` producer（[graphite-canvas.tsx](../../packages/react-native/src/graphite-canvas.tsx)）、唯一 `SceneHandoff` 队列、统一手势与输入仲裁（多选、框选、变换/吸附、端口连接/重接、路径/裁剪编辑、工具路由）、受限原位 `TextInput` Host、无障碍语义桥接及 L1 `<Background />`。
- **所有权清晰**：视口内部创建的 Runtime 绑定、producer 与原位 Host 在组件卸载时释放；调用方传入的 `CanvasEngine` 实例由调用方持有，不受 View 卸载自动销毁。
- **保留受控帧入口兼容**：`<CanvasView frame={...} gesture={...}>` 仅作为高级只读派生投影入口保留，复用同一 `SceneHandoff` 与 `render-scheduler.ts`，不建立第二套 producer 或权威状态。
- **消除应用层重复实现**：`apps/benchmark` 迁移至共享 `@canvexa/react-native` 运行时与 Widgets（仅保留固定 fixtures、双宿主 WP1 对比基准 `canvas-host.tsx`、故障注入与采样归档）；`examples/react-native-consumer` 切换至 `<CanvasView engine={engine}>` + `CanvasProvider` + Hooks，删除约 1,200 行应用层复制胶水。

### 2.2 完整 §13.1 公共 SDK 表面

1. **`@canvexa/core` 命令式与声明式统一入口**（所有操作最终进入同一 Command Dispatcher，不建第二 Store）：
   - `new CanvasEngine({ document, camera })`（兼容旧 `documentId` 构造）、`defineElement(...)`、`engine.use(plugin)`；
   - Leafer 风格句柄：`get` / `set` / `add` / `remove` / `find` / `group` / `ungroup` 及 `ElementHandle.set()` 命令代理；
   - xyflow 风格 `nodeTypes` / `edgeTypes` 注册糖与 `tx.create(type, { x, y, ... })` 便利转换（即时转为唯一 `TransformData.matrix`）。
2. **`@canvexa/react-native` Provider、组件与 9 个细粒度 Selector Hooks**：
   - `CanvasProvider` 向 `<CanvasView>` 及其子 Widgets 提供稳定 Runtime 引用（Context 引用本身不随帧变化）；
   - 9 个 Hooks：`useCanvas`、`useElement`、`useElementProperty`、`useElementConnections`、`useSelection`、`useViewport`（合并/节流相机摘要，逐帧姿态留在 UI Runtime）、`useHistory`、`useCommand`、`useConnectionState`；
   - 组件：`<CanvasView>`、`<Background variant="dots" | "lines" />`，以及接入 `CanvasProvider`（同时向后兼容显式 props）的 `<CanvasControls>`、`<CanvasToolbar>`、`<CanvasPortal>`、`<CanvasSelectionToolbar>`、`<CanvasMiniMap>`、`<CanvasScrollbars>`、`<CanvasInspector>`，并公开导出 `CanvasVideoPlayer` / `CanvasAudioPlayer` 且接入 `CanvasResourceLedger`。

## 3. 候选及排除理由

| 候选方案 | 排除理由 |
|---|---|
| 继续让消费端通过低层 `frame`/`gesture` 手工组装编辑、原位输入与语义 | 导致每个集成方复制上千行协议与状态机胶水，无法保证版本消账、原位屏障与资源退休一致，直接违反 §13.1、§13.4 与 REV-18。 |
| 在 `CanvasProvider` Context value 中直接放入逐帧 `camera` / `elements` 对象 | 任意平移或拖拽都会触发所有 React 订阅节点每帧重渲染，严重阻塞 RN JS，违反 §13.1 细粒度订阅约束。 |
| 采用 xyflow 风格的 React controlled `nodes`/`edges` 双向同步 state | 会在 React state 与 `CanvasEngine` 之间形成第二份可写权威并诱发同步环，违反 ARC-01、ARC-02 与 §13.1。 |
| 把 `apps/benchmark` 的辅助文件直接作为内部路径导出给消费端 | 违反包边界与独立发布要求（ARC-19、FUNC-14）；所有生产能力必须位于 `@canvexa/core` 与 `@canvexa/react-native` 公开根入口。 |

## 4. 官方 API 与锁定版本

- **依赖**：React `19.3.0`（`useSyncExternalStore` 细粒度外部 store 订阅）、RN `0.88.1`、`react-native-skia@3.13.1`、`react-native-reanimated@4.7.1`、`react-native-worklets@0.13.0`、`react-native-gesture-handler@3.3.0`。
- **已落地收敛模块（Stage 1A / 1C / 2A / 2C / 3A / 3B）**：
  - Core：`packages/core/src/{engine.ts,handle.ts,define-element.ts,plugin.ts,presentation.ts,transform-commit.ts,index.ts}`；
  - RN SDK：`packages/react-native/src/{canvas-runtime.ts,canvas-provider.tsx,hooks.ts,canvas-view.tsx,canvas-background.tsx,native-inplace-editor.tsx,canvas-semantics.tsx,canvas-semantic-keyboard.tsx,canvas-semantic-focus.ts,font-registry.ts,canvas-widgets.tsx,camera-widgets.tsx,selection-toolbar.tsx,canvas-inspector.tsx,video.tsx,audio.tsx,index.ts}`（注：`video.tsx`/`audio.tsx` 在根入口做 type-only 导出，运行时保留在可选子路径 `@canvexa/react-native/video` 与 `@canvexa/react-native/audio`，避免未装 `expo-video`/`expo-audio` 的消费端 Metro 打包失败）；
  - 独立验证消费端：`examples/react-native-consumer`（仅消费打包后的 `.tgz` 公共入口，0 私有导入）、`packages/example-card`。

## 5. 实验输入

- **独立消费端全链路（M1 / REV-18）**：在 `examples/react-native-consumer` 中通过离线 `.tgz` 安装 `@canvexa/core`、`@canvexa/react-native`、`@canvexa/example-card`，仅用公开 `<CanvasView engine={engine}>` + `CanvasProvider` + 9 Hooks + `<Background />` 执行自定义卡片、端口/连线、JS stall 拖拽、原位文本编辑、Undo/Redo、JSON 保存重载及 4 次同进程卸载重挂。
- **Benchmark 同口径回归**：收敛后以同一 B02/B05/B07/B09 fixture 复验三层调度画序、资源总账与场景交接（[canvas-runtime.md](../architecture/canvas-runtime.md)）。

## 6. 原始结果与已验证证据

- **Stage 1–4 收敛后已验证证据（代码 + 双端 Release 模拟器全绿）**：
  - **公共 SDK 与 Hooks**：`canvas-hooks.test.ts`、`canvas-runtime.test.ts`、`public-sdk-apis.test.mjs`、`font-registry-and-ios-input.test.ts` 全量通过；9 个 Hooks 基于 `useSyncExternalStore` 实现细粒度切片订阅。
  - **独立消费端减重与打包验证（Stage 3A / 4）**：`examples/react-native-consumer/src/` 删除 `consumer-frame.ts`（78 行）与 `use-consumer-gestures.ts`（342 行），`use-consumer-canvas.ts` 由 880 行精简至 218 行，总代码 **1,660 → 678 行（−982 净行）**，零私有导入；离线 `.tgz` 安装后 `tsc --noEmit` 0 错误，iOS（1,500 模块，`.hbc` 4.7 MB）与 Android（1,499 模块，`.hbc` 4.7 MB）`expo export` 均通过。
  - **Benchmark 收敛与双端模拟器实测（Stage 3B / 4）**：`sdk-grid.ts`、`sdk-semantics*.tsx`、`sdk-text-editor.tsx` 委托至 `@canvexa/react-native` 公开原语；iOS 27.0 与 Android API 36 Release 模拟器验证收敛后的 M1 SDK（`open-sdk`）网格切换、语义抽屉、原位 `TextInput` 与 B05 均零崩溃通过。
  - **既有真机 E09 基线**：独立 Android Release 归档探针（`a2530e4`）验证公开 `<CanvasView engine={engine}>` 点选、外部事务移位与 4 次同进程重挂（[h1-acceptance.md](../wp/WP11/P0/h1-acceptance.md)）。

## 7. 失败模式、退路与当前缺口

- **失败与退路**：若某个 Hook 或 Widget 脱离 `CanvasProvider` 挂载，显式 props 仍可独立工作或抛出可定位诊断错误；卸载视口时强制释放 producer、场景订阅、未完成手势会话与原位 Host，不泄漏到后续挂载。
- **已关闭的代码与模拟器缺口（Stage 1A / 1C / 2A / 2C / 3A / 3B / 4）**：Core 公共 API、原位编辑器/网格/语义迁入 SDK、统一 `CanvasRuntime`/`CanvasProvider`/9 Hooks/完整 `<CanvasView engine={engine}>`、独立 Consumer 迁移与双端打包、Benchmark 委托收敛及 340-worklet 零未绑定全局审计已全部完成并通过。
- **剩余缺口（真机延后）**：将收敛后的独立消费端 `.tgz` Release 构建部署至双端物理真机，完成 E09/M1/REV-18 物理机终验。

## 8. 影响的 Feature / ARC / REV

- **Feature**：`P0-EXTENSION-01`、`P0-WIDGET-01`、`P0-CAMERA-02`、`P0-NATIVE-01`、`P0-SEMANTICS-01`、`P0-CUSTOM-01`、`P0-CUSTOM-02`、`P1-CAMERA-01`、`P1-GRAPH-01`、`P1-MEDIA-01`、`P1-MEDIA-02`
- **ARC**：`ARC-01`、`ARC-05`、`ARC-12`、`ARC-19`、`ARC-20`
- **REV**：`REV-18`、`REV-20`

## 9. 回滚或迁移条件

- 收敛过程中保留受控 `<CanvasView frame={...} gesture={...}>` 接口以实现渐进迁移，严禁在迁移完成前破坏既有模拟器回归。
- 一旦独立 Consumer 与 Benchmark 在双端 Release 模拟器上通过收敛后的全套测试，须立即移除 `apps/benchmark` 中重复的生产宿主/原位编辑器/语义实现，防止双生产分支回流（§1.5、§17.3）。
- 未来若在物理包层面按 §13.2 拆分更多子 npm 包（如 `@canvexa/elements`、`@canvexa/graph`、`@canvexa/widgets`），必须通过新 ADR 保持顶层公共导出向后兼容并复跑 `FUNC-14` / `REV-18`。
