# H0–H5 架构收敛与生产强化

开发基线为 `3efac1b67e2c0c8e0e9234242838ea2b1e9b2e25`。Skia V3 实施规范 v1.1 SHA-256 为 `44302fc5d765698794c1f27b4934a9962f8feb6172430d2db5be1c2c413f526d`。锁文件 SHA-256 为 `5d25b887ae0b98b6b31f15826e3b410841cddec067b01865ef40d3a06fb08b28`。范围、设备、质量和阈值使用已有发布清单与 WP00 冻结配置。本阶段冻结新增业务能力，M4 暂停，M2 通过后才进入 H5。[P0 清单](../../docs/releases/p0.md) · [P1 清单](../../docs/releases/p1.md) · [冻结配置](../../docs/wp/WP00/P0/release-profile.md)

| 专项 | 状态 | 基线问题与影响范围 | 下一份判定证据 |
|---|---|---|---|
| H0 基线与观测 | BLOCKED | 已固定提交、规范、锁和旧证据；新增 Android 同进程采集。有效内容与物理输入的双端关联仍缺覆盖 | 用同一运行记录关联 APK、固定负载、设备时钟、实际呈现和输入序列，保存采集配置与原件 |
| H1-01 Android Native Heap | FAIL | 静态 B02 四次退出后真机 Native Heap Alloc 净增约 276 MiB。原生栈和单变量对照定位到初始全量投影的 Worklets 序列化与保留路径 | 跟踪精确销毁责任，以保留正常首帧的一次性交接复测 B02/B03 同进程样本和完整长稳。[H1 诊断](../../docs/wp/WP01/P0/production-hardening-diagnostics.md#h1-01-native-heap-增长) |
| H1 资源总账及 30 分钟 | BLOCKED | 部分应用级字节和队列已有采样，缺精确引用、GPU 驱动和 pin 对账 | 在 H1-01 根因定位后补 active、pending、in-flight、history/export/native 引用账，双端长稳和空闲高水位复验 |
| H2 三层调度与恢复 | FAIL | B02 真机窗口与 drawable 观测 P95 约 25 ms；B07 全量恢复解除压力至提交约 2,423 ms，prepare 至 UI apply 约 2,102 ms | 分别采实际目标 slot 和阶段预算，B07 拆开序列化、排队和 UI 安装并观测目标帧可见。[H2 诊断](../../docs/wp/WP01/P0/production-hardening-diagnostics.md#h2-b02-帧间隔与-b07-恢复) |
| H3 Canvas Runtime | BLOCKED | Benchmark 与 CanvasView 持有各自交互／宿主实现，迁移涉及公开消费链 | 先记录 [接口与迁移边界](../../docs/architecture/canvas-runtime.md)，随后迁移生产路径，第三方仅用公开包复验文档权威、原位、交互和释放 |
| H4 M0／M1／M2 独立签收 | BLOCKED | B02、B07、长稳仍失败，B05 逐帧、B10 完整冷态及设备矩阵仍欠样本 | 同一签名 Release 候选，按冻结清单关闭适用 ARC、FUNC、PERF、REV，分别独立签收 |
| H5 P1／M3 | BLOCKED | 依赖 M2 通过 | 使用既定 P1 清单与受影响的 P0 回归，独立签收 WP17.P1 |

每项使用下列交付记录，与本表相互链接。PASS 只适用于证据覆盖的对应专项。

| 字段 | 要求 |
|---|---|
| 构建身份 | Baseline SHA、Candidate SHA、dirty state、锁文件、构建/安装摘要、设备 OS/GPU/驱动/实际刷新、fixture/资产/字体与 profile 摘要 |
| 复现与根因 | 完整执行命令、实际观测、覆盖与误差、原始证据索引；说明对照改变的唯一变量、保留其他待验证路径 |
| 改动与回归 | 修改方案、涉及的发布能力和 ARC/FUNC/PERF/REV，已有与新增自动化回归及结果 |
| 前后对照 | 同设备、同 Release 配置和场景、同观测定义，归档逐次、最差一次及合并数据；保留失败记录 |
| 状态 | PASS / FAIL / BLOCKED；冻结红线与签收见现有 WP 和里程碑，未产生的 Candidate Commit 写待定 |

## 真机证据

- H0/H1-01 基线 Android arm64 Release APK SHA-256 为 `0992fb9db7916634df8e632916f2383bd58781593a7fc2e60236b7856ee2bdc9`。H1 记录普通 Release、单 Manifest 差异的剖析构建和单变量诊断对照。诊断候选由新增的采集工具及证据所在 Git 提交标识，生产修复 Candidate Commit 待定。[诊断与复现](../../docs/wp/WP01/P0/production-hardening-diagnostics.md)
- 历史原始双端呈现、压力、长稳、冷态和 B05 保留在 [WP01 证据](../../docs/wp/WP01/P0/evidence/)；对应条目仍按 [前一轮强化汇总](../../docs/releases/architecture-hardening.md) 的覆盖解释。
