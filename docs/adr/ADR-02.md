# ADR-02: 版本失效域与连续交互原子消账协议

- **状态**：Accepted（Stage 1–4 已完成 9 类版本域、多目标仿射 8 会话链、`ReadyPresentationUnit` 单元一致性及 REV-01/02+04/03 排列契约测试；真机跨通道物理呈现关联延后至实机阶段）
- **日期**：2026-12-03
- **规格依据**：实施与验收规范 v1.1 §4.2–4.4、§5.2–5.5、§10.6–10.7、§16.9、§18.1–18.2
- **工程基线**：`734444b`（传输与交接契约见 [scene-handoff.md](../architecture/scene-handoff.md)）
- **Owner**：Document & Runtime Protocol Owner
- **关联 Gate**：M1、M2（WP2 / WP6 / WP11）

## 1. 问题与约束

在 RN JS（权威 Document/Projector）与 UI Worklet（60/120 Hz 交互预览与 Graphite 录制）分离的多 Runtime 架构中，松手提交与下一轮交互必然与异步场景发布、Surface 重建及资源迟到发生乱序交错。必须根除五类协议缺陷：

1. **失效域混用（ARC-07、§5.2）**：若用单一模糊 `epoch` 或全局 `documentRevision` 混合表示文档重载、Surface resize、GPU 丢失与元素重建，会导致 resize 误杀已接受作者事务，或旧元素回调误写入同 ID 重建的新元素。
2. **双重位移与回跳（REV-01、REV-02）**：松手提交后若在 ACK 到达时就清除 UI 预览（而对应 Scene 尚未到达），画面会闪回旧位置；若 Scene 到达却未按 `commandId` 精确消账，会误清后续正在预览的第二次拖拽，或把第一次偏移叠加两次。
3. **半生效与版本撕裂（ARC-04、REV-04）**：图片、字体、端口或原生布局异步迟到时，严禁出现新 bounds/hit 搭配旧外观、或节点已移动而关联连线仍停在旧端点的混合态。
4. **队列无界或丢命令（ARC-15、REV-06）**：UI 暂停消费或高频事务突发时，传输队列必须有界且可收敛，绝不得以静默丢弃已接受的最终作者命令换取有界。
5. **概念混淆（ARC-11、§5.4）**：命令 `receipt`、UI 逻辑 `consume`、Graphite `submit`、GPU `completion` 与屏幕物理 `present` 是五个独立事件，严禁混为一谈。

## 2. 已固定的选择

### 2.1 九类正交版本失效域（禁止公共模糊 `epoch`）

| 版本字段 | 递增/变化触发原因 | 失效与隔离范围 |
|---|---|---|
| `documentGeneration` | 打开/替换/关闭逻辑文档实例（即使 `documentId` 相同） | 终结全部旧命令、旧 Scene、旧交互会话与旧异步结果 |
| `documentRevision` | 已接受作者事务、Undo/Redo（单调递增，永不倒退） | 受该事务影响的数据与投影依赖 |
| `sceneRevision` | Scene 投影成功发布（文档/Registry/度量变化均可触发） | 旧投影基线，不等于作者事务计数 |
| `registryRevision` | `PreparedElementDefinition` 安装激活 | 对应定义代码、几何、命中与缓存依赖 |
| `metricsRevision` | 字体度量、图片内在尺寸、宿主测量快照更新 | 依赖度量的布局与几何投影，不反写 Document |
| `surfaceGeneration` | View / Surface 重建或重挂载（resize 不增 `documentGeneration`） | 该 Surface 的呈现任务与录制器，**不取消已接受作者事务** |
| `gpuGeneration` | GPU Context / 设备丢失重建 | 该代际 GPU 句柄、纹理与录制上下文，**不取消作者事务** |
| `elementGeneration` | 删除后重建同 ID、锁定或定义热替换撤销资格 | 旧对象会话、输入句柄与迟到回调 |
| `routeEpoch` | Native mount 或输入路由新请求 | 旧 Native 挂载/布局/焦点/失焦回调 |

`SceneStamp = { documentId, documentGeneration, documentRevision, sceneRevision, registryRevision, metricsRevision }` 在各 `documentGeneration` 内单调递增；格式版本号 `schemaVersion` 仅描述文档持久化格式，不与运行期 generation 混用。

### 2.2 连续交互有界依赖链与 `CommitCoverage` 原子消账

- **有界容量**：单个 `CanvasEngine` 至多同时存在 **8 个**尚未消费的变换会话（含活动会话，`MAX_SESSIONS = 8`）；命令账本 `CommandLedger` 维护最多 16 个 origin、**64 条**待确认回执（[transform-sessions.ts](../../packages/core/src/transform-sessions.ts)、[engine.ts](../../packages/core/src/engine.ts)）。满额时拒绝开启新编辑手势并返回 `ENGINE_BUSY`，不影响相机导航与既有手势 finalize。
- **七步确定协议（§5.4）**：
  1. **Start**：校验可见 `ReadyPresentationUnit` 与 `EditGuard`（覆盖作者变换、父链/布局基线、`elementGeneration`、Registry 与度量版本），预留提交槽，加入贡献链。
  2. **Preview**：UI 按链顺序叠算当前与前序未消费贡献，命中、端口、连线与 L2/L3 读取同一有效结果。
  3. **End**：冻结操作；无未消费前序则发送带 `(originId, sequence)` 的可靠命令，否则留在 8 槽有界队列中，允许后续手势继续预览。
  4. **Commit**：JS 校验 generation、guard 与序号去重（重复命令返回原回执不建新事务），生成携带完整 `CommitCoverage`（`receipt` + `disposition: 'incorporated' | 'superseded'`）与 `revoked` 列表的 `ScenePublication`。
  5. **Join**：ACK 先到保留预览；Scene 先到用 `coverage` 中的完整 `receipt` 完成等价登记；无 coverage 的待提交目标候选不得先替换矩阵再等清预览。
  6. **Atomic consume**：在一个逻辑发布事务中安装 committed 投影、仅清除 `coverage` 指明的 `commandId` 贡献、基于新规范基线重算剩余未发送贡献并发布 effective 指针。
  7. **Advance**：前序消费完成后，队头待发手势按最新规范基线生成新 `EditGuard` 发送。若收到 `rejected` / `cancelled` 或 `superseded`，终止该命令及后续依赖贡献并恢复权威状态，禁止静默 last-writer-wins。
- **跨 Runtime 有界传输（`SceneHandoff`）**：最多 1 项在途、1 项有序候选与 1 个可合并延迟准备请求；稀疏增量预算 512 KiB / 10 s（精确基线匹配，失配立即转完整快照）；全量包采用 JSON + 去重受控句柄表（估算上限 64 MiB / 50,000 句柄）；发送后 700 ms 查询丢 ACK、单次全量重发、再 1,500 ms 进入可见等待恢复（[scene-handoff.ts](../../packages/react-native/src/scene-handoff.ts)、[scene-snapshot-transfer.ts](../../packages/react-native/src/scene-snapshot-transfer.ts)）。
- **整单元一致发布（`ReadyPresentationUnit`）**：绑定同一 `elementGeneration` 的 geometry、visual、bounds、hit、ports、route 与资源，携带 `producedFrom` / `retainedFrom` 与 `atomicGroupId`；父布局、端口与关联连线随依赖闭包同批发布，降级仅允许“新几何 + 占位”或“保留完整旧单元（撤销已删除/禁用资格）”。

## 3. 候选及排除理由

| 候选方案 | 排除理由 |
|---|---|
| 收到命令 ACK 立即清空 UI 拖拽预览 | ACK 到达早于 Scene 投影发布，导致元素先闪回旧位置再跳回新位置，违反 REV-02 与 ARC-11。 |
| 仅凭 `sceneRevision > localRevision` 猜测预览已生效并清空全部 transient | 无法区分目标是否真正被纳入、被外部覆盖还是尚有后续拖拽在预览，必然引发误清后续手势或双重位移。 |
| 使用单一递增整数 `epoch` 表示文档/Surface/GPU/元素版本 | 无法在 resize 或 GPU 重建时保留已提交作者命令，也无法精准隔离同 ID 删除重建后的迟到回调（REV-01/REV-03）。 |
| 无上限增量队列缓存全部历史 delta | UI 短暂暂停消费时引发内存爆炸，违反 ARC-15；改为有界 delta + 完整快照覆盖且保留 `CommitCoverage`。 |

## 4. 官方 API 与锁定版本

- **核心与传输实现**：[packages/core/src/types.ts](../../packages/core/src/types.ts)、[packages/core/src/engine.ts](../../packages/core/src/engine.ts)、[packages/core/src/transform-sessions.ts](../../packages/core/src/transform-sessions.ts)、[packages/react-native/src/scene-handoff.ts](../../packages/react-native/src/scene-handoff.ts)、[packages/react-native/src/scene-delta.ts](../../packages/react-native/src/scene-delta.ts)、[packages/react-native/src/scene-snapshot-transfer.ts](../../packages/react-native/src/scene-snapshot-transfer.ts)、[packages/react-native/src/use-engine-scene-handoff.ts](../../packages/react-native/src/use-engine-scene-handoff.ts)、[packages/react-native/src/sdk-drag.ts](../../packages/react-native/src/sdk-drag.ts)。
- **跨 Runtime 调度依赖**：`react-native-worklets@0.13.0`（`scheduleOnUI` / `scheduleOnRN`，一次性实参投递 mailbox）。

## 5. 实验输入

- **协议单元测试**：`packages/core/test/core.test.mjs`、`apps/benchmark/test/sdk-drag.test.ts`、`apps/benchmark/test/scene-handoff.test.ts`（覆盖 ACK/Scene 乱序、连续 8 会话满载、重复序号、旧 generation、过期 delta、丢 ACK 查询重发）。
- **B07 压力与丢 ACK 恢复**：10,000 元素 + 100 缩略图下突发 16 事务、故意暂停 UI 消费、强制过期 delta 全量恢复与丢 ACK 轮次（[projection-pressure.md](../profiles/projection-pressure.md)、[h2-transfer-profile.md](../wp/WP11/P0/h2-transfer-profile.md)）。
- **M1 8 s JS 阻塞拖拽**：双端 Release 模拟器与 iPhone 18 Pro 真机连续拖拽并校对唯一回执与 Undo/Redo（[m1.md](../profiles/m1.md)）。

## 6. 原始结果与已验证证据

- **自动化协议与排列回归（Stage 1–4 全部通过）**：全工作区 **93 文件 / 426 项 Vitest 用例**全部通过，含：
  - `packages/core/test/multi-target-transform.test.mjs`：多目标 `translate`/`scale`/`rotate`/`matrix` 仿射链、相交目标集与祖先-后代链合并、settle 重算与 8 会话上限；
  - `packages/react-native/test/quality-and-units.test.ts`：`ReadyPresentationUnit`（`producedFrom`/`retainedFrom`/`atomicGroupId`）与 `validatePresentationUnits` 一致性校验；
  - `apps/benchmark/test/rev-permutations.test.ts`（5 项）：覆盖 **REV-01**（拖拽结束 + `surfaceGeneration` 1→2 resize + 延迟 ACK）、**REV-02+04 §16.9 联合排列**（拖拽 1 已提交 + 拖拽 2 预览 + 保留旧单元 + `registryRevision`/`gpuGeneration` 变更 + 原子收敛）、**REV-03**（删除重建同 ID + 同 `documentId` 重载下拒绝旧命令与旧 `NativeTextRoute` 回调）。
- **Android 真机 B07 交接（`a2530e4`）**：普通增量、强制全量恢复与丢 ACK 三种路径均精确消费连续 8 个作者回执（余数 0）并保留全部 16 次事务；窗口读回依次验证 `1:17`/`1:33`/`1:49`/`1:65`/`1:81`/`1:97`；进入后台 11 s 后返回仍完成提交并清空待确认回执（E04–E08，见 [h2-transfer-profile.md](../wp/WP11/P0/h2-transfer-profile.md)、[h1-acceptance.md](../wp/WP11/P0/h1-acceptance.md)）。
- **iPhone 18 Pro M1 JS stall**：8,001–8,002 ms 阻塞期间持续拖拽并在恢复后按序号 1→2→3→5→6 精确收敛，无双重位移（[m1.md](../profiles/m1.md)）。

## 7. 失败模式、退路与当前缺口

- **失败与退路**：delta 基线失配立即停止增量重放、保持当前有效画面并请求全量快照；全量准备失败保留上一有效单元、返回诊断并允许单次受控恢复，重复失败进入可见错误状态而不死循环重试。
- **已关闭的代码缺口（Stage 1A / 1B / 3B）**：多目标仿射变换链（`packages/core/src/transform-commit.ts` + `transform-sessions.ts`）、`ReadyPresentationUnit` 契约与调度集成（`packages/core/src/presentation.ts` + `render-scheduler.ts`）及 REV-01/02+04/03 自动化状态机回归均已落地通过。
- **剩余缺口（真机延后）**：双端真实硬件上叠加物理 GPU 呈现屏障、真实字体/图片异步迟到与真机 Surface/GPU 切换的 REV-01/02/03/04 实机取证。

## 8. 影响的 Feature / ARC / REV

- **Feature**：`P0-SCENE-01`、`P0-INPUT-01`、`P0-EDITOR-01`、`P0-GRAPH-01`、`P0-GRAPH-02`、`P0-DOCUMENT-01`、`P0-PERFORMANCE-02`、`P2-COLLAB-01`
- **ARC**：`ARC-04`、`ARC-07`、`ARC-08`、`ARC-11`、`ARC-15`
- **REV**：`REV-01`、`REV-02`、`REV-03`、`REV-04`、`REV-06`

## 9. 回滚或迁移条件

- 9 类正交版本域、有界命令账本与基于 `CommitCoverage` 的逻辑原子消账属于核心正确性协议，不可简化或回退为无 coverage 猜测。
- 若未来进入 M4 协同编辑（`P2-COLLAB-01`）需支持多端并发冲突合流，须在保留本地有界依赖链与 `CommitCoverage` 语义的基础上，通过独立 ADR 扩展远程操作 rebase/CRDT 边界并全量回归 `REV-01–04`。
