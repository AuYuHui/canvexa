# H1-01 对象引用链与销毁责任

基线 `970620b4e1efaac0105581208c634fb085bc77b0`。依赖以仓库锁文件和实际 native 源码为准。旧真机 E01 四次退出后净增 282,964 KiB，E02 省略初始完整 UI 投影后净增 12,134 KiB。首次挂载 trace 的最近应用 ELF 中 Worklets 约 50 MiB，最重调用路径经过 `SerializableObject` 构造和 `JSIWorkletsModuleProxy::toOptimizedObject`。这个 trace 在首次挂载末尾前 overrun，只能解释覆盖区间内的采样分配。[对照及原件](../../WP01/P0/production-hardening-diagnostics.md#h1-01-native-heap-增长)

## 基线的强持有边

| 路径 | 谁持有 | 正常释放责任与必要观察 |
|---|---|---|
| RN CanvasEngine → `prepareCanvasScene` | 引擎至当前 Document/Scene；React 初始值、作者已确认基线与准备缓存至派生场景、Picture、Path 和程序 | Document 替换由引擎换代。React 初始层和作者基线按各自退出路径放掉引用。缓存逐次替换，只能说明应用侧移除引用。[场景准备](../../../../packages/react-native/src/sdk-scene-prepare.ts) · [引擎](../../../../packages/core/src/engine.ts) |
| `useSharedValue` → `makeMutable` → `createShareable` | 锁定 Reanimated `mutables.native.ts` 把初值送给 host，guest decorator 也捕获 `initial`，并以 `latest` 作 RN 读缓存 | 锁定 Worklets `shareable.native.ts` 分别 `createSerializable(initial)` 和 `createSerializable(guestDecorator)`。`Shareable.cpp::initHostValue` 清理 `initial_` 与 `decorateHost_`，`decorateGuest_` 随 Shareable 寿命释放。改变 host 当前值不会主动清除旧 decorator 闭包 |
| `createSerializable` 和 NativeState | `SerializableObject` 保存字段及子对象 `shared_ptr<Serializable>`。数组及对象以 RN JS 对象为 WeakMap 键，序列化结果在键存活期间可被缓存；远程函数另有弱引用路径 | 同一个 JS 对象在一次传输中经过缓存可共用 native 结果。UI `toJSValue` 会物化 Runtime 自身的 JS 对象。native 引用计数何时归零、Hermes 何时收集键与 guest 仍需运行时观测 |
| `scheduleOnUI` / `scheduleOnRN` | 锁定 `threads.native.ts::flushUIQueue` 在 microtask 内序列化 worklet 与参数数组，交给原生 UI 队列。反向消息通常只有序号、版本、回执、命令和测量 | 把完整负载作为一次调度的参数，并让 worklet 的稳定闭包只捕获句柄。超时和卸载终结应用引用。Worklets 执行、丢弃任务或释放缓存时才有机会回收 native 对象 |
| `useAnimatedReaction` / `useDerivedValue` / `useFrameCallback` | Reanimated mapper 和帧回调持有 worklet 及 SharedValue 句柄。派生值首次可在 RN 求值，能够间接读出 SharedValue 的初值 | 保证相关回调注册时不存在全量初值。停止 mapper/回调，清理活动投影、在途候选、帧状态和资源引用。单凭 React effect 清理不能证明 C++ 析构 |
| SceneHandoff／SceneDelta | 一份在途、一份有序候选和一个待准备请求；Benchmark 还持有上一确认的 RN 投影用于 delta | 应用 ACK 消费在途，精确基线失败仅允许受控恢复。旧基线和候选替换；close 停止计时和释放应用队列。重复确认不会复活旧数据。[队列](../../../../packages/react-native/src/scene-handoff.ts) · [增量](../../../../packages/react-native/src/scene-delta.ts) |
| Picture / Raster / Image | 准备缓存、active/candidate UI 条目、Raster Worker 邮箱、Image Cache 的驻留和 Export pin 可以共享底层引用 | Picture／Path 随各 owner 退役，位图迟到结果按请求和代际判断，活跃录制对象仍由原生使用。JS 包装和真实纹理是不同计量域。[Raster](../../../../packages/react-native/src/sdk-raster-cache.ts) · [Image Cache](../../../../packages/react-native/src/sdk-image-cache.ts) |
| Native Host 与 Graphite Recording | Native route 保留 session/epoch，录制持有 GPU 工作依赖。提交成功后 JS 录制 wrapper 可按 Skia 契约释放；失败阶段不同 | Native route 需要当前的输入和呈现信号。Graphite 原生队列与 GPU 完成的时间由后端保证。submit、logical ACK、pendingFrames 均无法独立证明实际呈现或原生资源释放。[录制契约](../../../../packages/react-native/src/graphite-recording.ts) |
| Decode／Raster／Export Runtime | 工作线程惰性创建，可跨不同画布使用；任务及回调按独立作用域持有图片和准备数据 | 每个 host 清自己的请求、结果和 pin；缓存线程继续存在属于有界进程资源。释放单个画布无需重启 Runtime。[解码](../../../../apps/benchmark/src/sdk-images.ts) · [导出](../../../../packages/react-native/src/sdk-export.ts) |

## 截至候选的结论

1. 基线创建 SharedValue 时有两条从 serializer 入口到初始对象的边。两条边可以指向同一个缓存的 native 图，无法从栈确认两次完整递归复制。默认 CanvasView 还会在首个 RAF 准备并发送一份独立场景；Benchmark 和受控 Consumer 则在各自挂载中从完整 SharedValue 初值开始。候选让三条初始路径只传小状态给 `useSharedValue`。
2. 在 `.set` 之后仍可能存在 RN 基线、序列化缓存、UI 当前状态、缓存图片、预备定义、原生录制或导出 pin。轻量初始化去掉了已知的 guest decorator 大字段入口。一次性参数传输仍会序列化，并持有到任务被消费及不再有缓存／引用。
3. 场景更新时原队列本身是常数个投影槽。轻量初值加完整对象传输的 E03 在 Android 二十轮退出后仍增 277,833 KiB，紧凑数据的隔离对照增 36,780 KiB。两者首次挂载的画布区域逐像素一致。旧完整快照与尚在执行的 GPU 工作之间的重叠持有，以及图片与交互混合负载的增长，需要独立的退休证据。[同进程原始数据](h1-acceptance.md)
4. `measureCanvasScenePayload` 的 handle 是出现次数。同一 Prepared Node 的图片可能复用相同 JS wrapper，也可能因为同一原生引用在不同 Runtime 有多个 wrapper。B07 基线的 9,810 是传输估算出现次数，无法推导实际 GPU 资源数。Scene 索引中的重复引用也须保留语义和顺序。
5. 证据定位到 Canvexa 的初始投影接线和对应的实际 Worklets 分配。上游原语在普通使用范围内执行的析构责任、后台和失效的精确 native 包装寿命，仍待运行时验证。没有生产依赖重启、GC 或上游补丁。

B03 与 B07 另有一条图片接线。编码数据从 RN 交给进程级 Decode Runtime，检查后的延迟图像返回 RN 进行栅格准入，再交 Decode Runtime 物化，栅格结果返回 RN。准入任务结束会处置延迟图像，取消后到达的栅格结果也会被处置。`ImageCache` 在任务结束时可报告累计的 `images`，`atlas.set(snapshot)` 将整个视图交给 UI。这条链以小型空视图初始化，退出时停止接收 RN 发布、撤销缓存引用并清空 `atlas`。缓存撤销只退休自身的持有关系，已发布图像可能仍由 UI wrapper 或原生录制引用。进程增长和应用侧 100 张图片的预算数无法独立归因于该链，需要把原生分配时间与解码、传输、录制及卸载对应起来。[编解码跨 Runtime 路径](../../../../packages/react-native/src/image-decode.ts) · [图片发布](../../../../apps/benchmark/src/sdk-images.ts) · [缓存报告与退休](../../../../packages/react-native/src/sdk-image-cache.ts)

锁定版本为 Reanimated 4.7.1、Worklets 0.13.0、React Native 0.88.1、Hermes 编译器 260318099.0.5、Skia 3.13.1。相关依赖入口是 Reanimated `src/hook/useSharedValue.ts`、`src/mutables.native.ts`，Worklets `src/memory/shareable.native.ts`、`src/memory/serializable.native.ts`、`src/threads.native.ts`，以及 C++ `SharedItems/Shareable.cpp`、`SharedItems/Serializable/SerializableObject.cpp`。生产接线见 [Benchmark](../../../../apps/benchmark/src/sdk-interaction.ts)、[CanvasView](../../../../packages/react-native/src/canvas-view.tsx) 和 [独立 Consumer](../../../../examples/react-native-consumer/src/use-consumer-canvas.ts)。[锁文件](../../../../pnpm-lock.yaml)
