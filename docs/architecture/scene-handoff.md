# 跨 Runtime 场景交接

CanvasEngine 在 RN Runtime 保留唯一 Document、稳定 SceneStamp 和作者命令账本。默认 `<CanvasView engine={engine}>`、独立 Consumer（已收敛至 `<CanvasProvider>` + `<CanvasView engine={engine}>`）以及 Benchmark 的场景交接均复用 `SceneHandoff` 与 UI mailbox；受控帧入口继续保留给 Benchmark 探针与自定义宿主。[H1 引用审计](../wp/WP11/P0/h1-reference-audit.md) · [Canvas Runtime](canvas-runtime.md)

| 阶段 | 持有者与可见性 | 将资源交给谁 |
|---|---|---|
| Preparing / Published | RN 从引擎准备当前版本，队列 owner 决定何时发送 | 最多一项在途、一项有序候选及一个可合并的延迟准备请求 |
| Transferred | Worklets 的一次性实参从 RN 到 UI。接收 worklet 捕获 mailbox 句柄，完整 payload 作为参数 | UI 物化并放入一个候选槽。该动作可测量，仍无画面替换 |
| Installed / Activated | UI 校验完整 packet 的 stamp、数量和句柄；稀疏更新要求精确 active base。一次更新 effective scene 并保留对应命令回执 | UI 给 RN 发轻量逻辑 ACK。失败保留旧画面；冷态在激活以前暂停 Graphite 录制 |
| Submitted / Presented | 单 producer 取得 active frame，沿现有三层顺序录制并提交；原生探针另行观测画面版本 | 提交回执和实际呈现证据分别报告。Native input handoff 继续使用对应平台的既有呈现屏障 |
| Retired / Released | 失效版本、退出、失败或重复发布放掉对应应用引用 | 跨 Runtime 快照、缓存、导出与原生录制按持有者分别结束。Native 物理析构需要相应执行域证据 |

完整投影使用 JSON 字符串运送纯数据和去重的受控句柄表。原有节点顺序、clip、空间索引、端口、路径和资源引用在 UI 得到完整候选后一起生效。路径、Picture、SkImage、已支持的 Worklet 和 typed array 沿锁定 Worklets 的原先传输语义穿越 Runtime，表按发送端对象身份去重。TypedArray 传输不推断为零拷贝，原生句柄复用也只针对已经验证可传输的类型。

候选的 64 MiB 估计预算使用 UTF-16 上界、句柄占位及 typed array 字节，句柄上限 50,000。此额度用于候选准入，资源的实际 GPU 分配另计。冻结范围的极端几何和自定义定义仍需验证这份执行预算。稀疏更新继续使用 512 KiB 与 10 秒年龄预算。发送后 700 ms 查询，随后最多一次全量重发，再持续 1,500 ms 进入等待可见状态。受控 UI 暂停和后台不计入 ACK 期限。解码失败、迟到代际和旧基线不会替换 active，重复 ACK 只能消账一次。[排序、背压和确认](../../packages/react-native/src/scene-handoff.ts) · [传输编解码](../../packages/react-native/src/scene-snapshot-transfer.ts)

B07 指标分开记录 RN prepare、数据编码、Worklets 显式序列化、到 UI 首语句的传输和 native materialize、候选解码／校验、安装激活及 Graphite 录制各步骤。原生队列等待与 Worklets 参数物化仍共享一个观测区间；照片／窗口读回和实际帧时间分别归档。[H2 传输验证](../wp/WP11/P0/h2-transfer-profile.md)
