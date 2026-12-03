# WP00.P0 设备、负载与预算

该表用于按实施规范 §11.3 和 §16 核对准入。门槛数值沿用规范 v1.1。当前列出的设备配置和已实现资源限制是复验基线，正式准入批准版本待登记。功能范围和对应阶段见 [P0 Release Manifest](../../../releases/p0.md)。

## 设备与验收口径

| 档位 | 已获得的具体设备与配置 | 现有观测及缺项 |
|---|---|---|
| iOS 边界／低内存 | 应用签名 Release 的 `MinimumOSVersion=16.4` | 同档设备、冷态、故障恢复和完整输入待验 |
| iOS 主流 60 Hz | 待登记具名设备 | 主流目标实际呈现 P95 ≤ 1000／60 ms，input-to-visible P95 ≤ 50 ms，目标 slot miss ≤ 5% |
| iOS 120 Hz | iPhone 18 Pro、iOS 27.2.1、Apple Metal、3×。B01 观测 120 Hz，十轮结束热状态均为 nominal | drawable 呈现样本已保存。B06、内容标签、输入序号和 slot 测量精度待验。[iPhone B01](../../WP01/P0/evidence/ios-device-b01-replay.json) |
| Android 边界 | Release manifest 为 API 26、Vulkan 1.1 required | 同档具名设备和驱动待登记。边界目标 P95 ≤ 1000／30 ms，输入 P95 ≤ 100 ms，目标 slot miss ≤ 10% |
| Android 主流 60 Hz | 待登记具名设备 | 主流 60 Hz 目标及另一 GPU／驱动待测 |
| Android 高刷 | 23049RAD8C、Android 15／API 35、Adreno 725、Vulkan 设备、驱动采集见 WP01、440 dpi。B01 观察到 120 Hz 物理模式 | 已获两宿主窗口至显示时间线和 GraphiteView 故障注入恢复。需补 B06、重复、内容归属及输入序号。[Android B01](../../WP01/P0/evidence/android-device-b01-replay.json) |
| 不支持／故障 | Android 真机四阶段录制异常注入；其他真实不支持能力的设备待登记 | 注入用于恢复验证。真实不支持状态及文档保留单列验收。[注入与重挂](../../WP01/P0/evidence/android-device-recording-recovery.json) |

高刷 120 Hz 目标为实际有效帧 P95 ≤ 1000／120 ms、目标 slot miss ≤ 5%、input-to-visible P95 ≤ 35 ms。90 Hz 目标按该刷新率计算周期。P95 和 miss 独立判定，重复内容、首尾采样及时钟误差必须登记。iPhone B01 的 8.341 ms P95 是目标内容未经标记的 drawable 样本。Android B01 的 8.384／8.385 ms P95 取应用窗口关联的 SurfaceFlinger 观测。两份证据用于宿主比较，B06 有效帧判定仍待校准。 [测量覆盖](../../WP01/P0/measurement-coverage.md)

冷态 B10 按每种独立重置至少 5 次的最大值判定。主流设备的首次可交互、正常质量及首次效果／字体分别为 1,000、2,000 和 500 ms；边界档分别为 2,000、4,000 和 1,000 ms。宿主取得前的等待单列。30 min soak 的进程指标增量目标为 32 MiB 与稳定基线 10% 中的较大者，GPU、解码器、Native、历史和导出的引用另按各自账本核对。

## Fixture 锁定进度

| ID | 当前代码、证据和待冻结输入 |
|---|---|
| B01 | 100 个基本图形、文本及图片，4 个边，固定本地资源和 25 s 相机路径。已有双端真机宿主对照。[输入和摘要](../../../profiles/b01.md) |
| B02 | 10,000 图元记录含 40 条固定边，初始 1,000 个可见矩形；固定 25 s 平移／缩放。60 Hz 真机有效内容、输入到呈现、常规质量和队列计数待采。[B02/B06](../../../profiles/vector-load.md) |
| B03 | 10,000 元素、100 张图及其 100 条文字标签、90 条边，缩略图 256 px 宽。有 Release 模拟器解码和资源证据。[输入和图像档位](../../../profiles/b03.md) |
| B04 | 固定 1,000 元素，100 项选区、多级 Group、边及裁剪。已归档 fixture、双端图形和吸附证据。[拓扑和选择](../../../profiles/b04.md) |
| B05 | 已固定 1,000 元素、20 可见混合卡片和 15 条边。双端 Release 模拟器验证竞争点按、单原位输入、草稿、取消、提交及窗口读回。真机逐帧覆盖与物理输入仍待验。[B05](../../../profiles/b05.md) |
| B06 | 1,000 图元记录含 10 条固定边，初始 100 个简单矩形。固定相机路径与 B02 共用。120 Hz 真机有效帧、实际刷新时段和输入待采。[B02/B06](../../../profiles/vector-load.md) |
| B07 | 双端图像暂存、投影挤压、过期恢复和丢确认用例。P1 媒体及重效果独立案例。真机 GPU、压测总预算和长时曲线待验。[图像压力](../../../profiles/raster-pressure.md) · [投影压力](../../../profiles/projection-pressure.md) |
| B08 | P2 100,000 元素提案。现行 P0 公开文档 API 在边界返回明确错误，已有 Node 基线。[P2 文档流式加载](../../WP11/P2/streamed-documents.md) |
| B09 | degree 8／64／256，深度 4／16／32，后代 100／1,000，多选 1／100／500。各档真机交互支持和预算待签收。[拓扑负载](../../../profiles/b09.md) |
| B10 | Android Release 模拟器的新装、清缓存和升级各有 5 次样本，Android 真机完成 1 次升级后的正常画面及点选验证，iOS Release 模拟器完成 1 次新装和点选验证。分档真机冷态和已交付效果首次使用待验。[B10](../../../profiles/b10.md) |
| B11 | 固定中英文字体、字号和连续缩放。双端 Release 有画面及回放证据，真机有效内容、glyph 栅格与触摸反馈待采。[B11](../../../profiles/b11.md) |

## 当前可观测的资源边界

| 通道 | 已实现限额与满载动作 | 待验收边界 |
|---|---|---|
| 文档及几何 | 文档 4,194,304 个 JSON 字符、10,000 元素、1,000 资产、深度 32；坐标绝对值 ≤ 1,000,000，仿射条件数 ≤ 1,000,000，相机缩放 1/64 至 32。越界输入经 SDK 校验拒绝。[Document](../../../../packages/core/src/document.ts) · [Math](../../../../packages/core/src/math.ts) · [Camera](../../../../packages/core/src/view.ts) | GPU 数值精度、固定边界图元与实际像素可读性 |
| 交互、命令与回执 | Core 变换 session 上限 8；Engine 待确认扩展回执上限 64。保留已接受请求直到消费确认。[变换会话](../../../../packages/core/src/transform-sessions.ts) · [Engine 回执](../../../../packages/core/src/engine.ts) | 覆盖所有命令来源的字节与受阻时间 |
| Scene 传输 | 1 个等待 UI ack、1 个有序候选、1 个可替换 deferred refresh。delta 限 512 KiB 估计大小，10 s 有效期。Benchmark 在 700 ms 查询，随后 1,500 ms 补发，再过 1,500 ms 报告等待恢复。过期或不能应用时发送全量方案，保留回执。[传输实现](../../../../packages/react-native/src/scene-handoff.ts) · [B07 证据](../../WP11/P0/evidence/scene-queue-budget.json) | 完整 snapshot、JSI、Picture 及 GPU 的分阶段资源字节和总驻留 |
| Camera／会话预览 | 画布相机使用当前 pose；UI 变换贡献上限 8，合并同一活动操作的后续采样。[UI 拖动](../../../../packages/react-native/src/sdk-drag.ts) | FramePlan、悬停等所有通道的字节及最长排队时间 |
| 几何、布局、路由和 Picture | 已记录文档数值域、B09 degree／深度成本、Picture 重用与局部失效。[B09](../../../profiles/b09.md) | 固定并发、单任务 CPU 与待构建字节，按设备冻结可退出阈值 |
| 图片暂存、解码及缓存 | 默认并发 3，解码缓存 64 MiB，编码暂存 32 MiB、等待 10 s。B07 压力配置为缓存 16 MiB、编码 96 KiB。达到约束时执行等待、质量回退或错误恢复。[缓存实现](../../../../packages/react-native/src/sdk-image-cache.ts) · [编码暂存](../../../../packages/react-native/src/encoded-image-budget.ts) | GPU 上传与纹理引用总量、外部分配、不同设备峰值 |
| Native Host | M1 候选仅挂载单个原位编辑器，屏幕控件有独立路由。Android 窗口读回及 iPhone 实际呈现覆盖已记录的退出样本。[交接实测](../../WP01/P0/measurement-coverage.md#真机原位交接信号) | 受限原位各生命周期状态同时在线的证明、screen mount 与测量预算、焦点和取消时限 |
| Graphite 录制提交 | 任一时刻一个 open recording，producer 在 pending 达 2 时推迟新录制。调用边界失败隔离 producer，每次显式重挂产生新宿主。[录制 wrapper](../../../../packages/react-native/src/graphite-recording.ts) · [真机恢复](../../WP01/P0/evidence/android-device-recording-recovery.json) | 1／2 容量同负载对照、recording 和 Surface／GPU 代际资源字节 |
| 媒体 | P0 预留文档资产。P1 动态图片同时最多 4 个可见源，编码输入限 8 MiB、1,048,576 像素；原生音视频按单独 profile 验收。[动态图像](../../../profiles/animated-images.md) | P1 真实解码、纹理、播放和 GPU 总驻留 |
| 历史／导出 | 64 条历史和 8,388,608 JSON 字符为裁剪目标，保留最新单条的例外。导出最多 4,194,304 像素、每边 4,096、2,048 节点、32 资产，默认等待 5 s、上限 15 s，单作业占用导出队列。[History](../../../../packages/core/src/history.ts) · [Export](../../../../packages/core/src/export.ts) | 大事务单条的实际内存、历史与导出的联合 pin 字节、取消与释放峰值 |
| 故障隔离 | 四边界注入在当前 Graphite producer 内停止后重挂释放。已获 Android 真机静态像素和代际样本。[恢复记录](../../WP01/P0/evidence/android-device-recording-recovery.json) | 真实原生异常与资源回收的对账、隔离最大驻留时限 |

固定输入已记录的项目沿用对应版本。空缺按 WP0/WP1 继续验证，正式设备资源包络及版本批准仍待签收。
