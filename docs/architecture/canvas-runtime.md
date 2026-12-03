# Canvas Runtime 接口草案

H3 的开发基线为 `3efac1b6`，候选提交待定。依据 v1.1 §3.1、§5、§7、§10、§11、§12 和 §13.1。状态为 BLOCKED，正式 SDK 迁移及真机回归待执行。[H0–H5 台账](../../.planning/canvexa-milestones/hardening.md)

## 现场接口与职责

| 模块 | 当前职责与迁移证据 |
|---|---|
| `CanvasEngine` | 唯一可写 Document、Registry、History、事务和 revision。可订阅已发布 Scene。[引擎](../../packages/core/src/engine.ts) |
| SDK `CanvasView` | 接收 engine 的入口提供简化相机、点选和视口。控制帧入口接收调用方准备的同一引擎派生画面。[CanvasView](../../packages/react-native/src/canvas-view.tsx) |
| Benchmark 交互 | 自己编排原生事件、选择、编辑、提交与交接。通用协议已部分在 SDK，接收和恢复仍依赖 Benchmark 实现。[控制器](../../apps/benchmark/src/sdk-interaction.ts) · [交接](../../apps/benchmark/src/sdk-author-handoff.ts) |
| 原生渲染 | Benchmark `GraphiteHost` 与 SDK `GraphiteCanvas` 共用帧准入和画序逻辑，分别管理 producer、录制结果和诊断回调。[Benchmark](../../apps/benchmark/src/hosts/graphite-host.tsx) · [SDK](../../packages/react-native/src/graphite-canvas.tsx) |

## 目标接口

`CanvasView engine={engine}` 负责一个挂载视口及其唯一 producer。`CanvasProvider` 向这个视口及其 React Widgets 提供稳定的 Runtime 引用；视口内部创建的绑定在卸载时释放，调用方传入的 `CanvasEngine` 由调用方持有。Runtime 包含命令、订阅、路由、资源及观察接口。它通过 `CanvasEngine` 发起事务并读该引擎的发布版本。

- `useCanvas` 返回稳定的 Runtime 控制接口。`useCommand` 通过同一命令入口分发 Widget、触摸、键盘和程序化动作，接受后的事务通过 Receipt 和 SceneStamp 消账。
- `useElement`、`useElementProperty`、`useElementConnections` 订阅权威引擎的局部投影或字段，元素标识与世代共同决定选中和连接归属。换文档必须执行明确的引擎替换事务，更新 document generation。
- `useSelection`、`useConnectionState` 观察尚未提交的交互状态与终端反馈，连续预测继续由 UI Runtime 驱动。`useViewport` 向 React 发布合并后的相机摘要。逐帧姿态和指针序列留在 UI Runtime。
- `useHistory` 提供引擎历史的窄订阅。现有 Controls、Toolbar 和 Portal 保留公开调用习惯，接到 Runtime 的命令和视口接口。Background 接到 L1 样式输入，生产 Surface 由 CanvasView 持有。
- 现有控制帧入口继续接收派生投影。主机只接收一次采样的 pose、准备单元、输入序列和 stamp。过期版本拒收或走原协议的有界补发。

## 发布、原位与资源

作者侧写入由 RN Runtime 完成。UI 持有已经校验的 SceneStamp 和准备单元、相机、手势预览及选中；Decode Runtime 处理有界解码任务。创建新的 producer 需要匹配当前 Surface/GPU generation，旧回调与旧输入按 generation 和路由检查。编辑结束按目标 stamp 的真实可见证据交回输入归属，取消和异常退出保留草稿责任。

一个 Runtime 同时跟踪准备、active、pending、in-flight 和已退休引用。所有者持有时增加对应账项；相同资源跨持有者只计一次实际字节并保留引用计数。资源释放按对应执行域和验证信号发生。历史和导出分别登记 pin；Surface 或 GPU 换代只影响该代资源。H1 诊断会约束实际释放契约及可测性。

## 迁移顺序与验收

1. 用公开 `SceneHandoff` 的发送、接收、去重与恢复契约驱动相同的 Benchmark 与独立 Consumer。保留 out-of-order、遗漏回执、迟到版本、队列预算及命令精确消账回归。
2. 用 SDK 管理一个相机与手势仲裁路径，并以平台输入、编辑器和呈现观察作为现有原生接口的适配层。Benchmark 保留 fixtures、故障注入、样本归档和压力触发。
3. 让公开 `CanvasView` 成为 Benchmark 和独立 Consumer 的同一生产入口。合并 producer 所有权、设备代际与实际录制／呈现协议，按 H2 三层调度的画序和预算回归。
4. 通过打包 SDK 的独立 iOS/Android Release 验证 engine、Provider、Hooks 和 Widgets。覆盖现有公开入口、局部订阅、事务、撤销、重载、B05 真实输入法和原位交接、迟到资源与同进程退出。完成证据进入 H4 及 WP17.P0。

前后同口径数据以同一独立消费 fixture、相同 SDK 公开操作、相同设备与发布档配置采集。候选实现、自动化回归与双端原始证据待补。
