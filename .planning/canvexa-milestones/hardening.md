# H0–H5 架构收敛与生产强化

专项 H0 的开发基线为 `3efac1b67e2c0c8e0e9234242838ea2b1e9b2e25`。H1–H2 本轮基线为 `970620b4e1efaac0105581208c634fb085bc77b0`，生产候选为 `a2530e4b9a47fb6bbca0e63f3bd042fc82b6e042`。Skia V3 实施规范 v1.1 SHA-256 为 `44302fc5d765698794c1f27b4934a9962f8feb6172430d2db5be1c2c413f526d`。锁文件 SHA-256 为 `5d25b887ae0b98b6b31f15826e3b410841cddec067b01865ef40d3a06fb08b28`。范围、设备、质量和阈值使用已有发布清单与 WP00 冻结配置。本阶段冻结新增业务能力，M4 暂停，M2 通过后才进入 H5。[P0 清单](../../docs/releases/p0.md) · [P1 清单](../../docs/releases/p1.md) · [冻结配置](../../docs/wp/WP00/P0/release-profile.md)

| 专项 | 状态 | 基线问题与影响范围 | 下一份判定证据 |
|---|---|---|---|
| H0 基线与观测 | BLOCKED | 已固定提交、规范、锁和旧证据；新增 Android 同进程采集。有效内容与物理输入的双端关联仍缺覆盖 | 用同一运行记录关联 APK、固定负载、设备时钟、实际呈现和输入序列，保存采集配置与原件 |
| H1-01 Android Native Heap | BLOCKED | B02 初始大投影的增长已定位。最终候选保留完整画面，独立二十轮静置后净增 40,952 KiB。B03 二十轮静置后净增 108,585 KiB，默认 CanvasView 已完成 Android 真机四次重挂 | 继续追踪 B03 退出后的分配归属和精确 native 析构时点。[H1 证据](../../docs/wp/WP11/P0/h1-acceptance.md) |
| H1-02 资源总账及 30 分钟 | FAIL | Android 同进程混合负载 30 分钟后 PSS 净增 123,672 KiB，超出 32,768 KiB 门槛。iOS 设备连接 BLOCKED。应用 Ledger 已接入场景、缓存图片及导出 pin | 定位进程映射残留并补齐底层 GPU、Recording、历史、Native 和媒体对账。[真机数据](../../docs/wp/WP11/P0/h1-acceptance.md#e12-android-混合长稳) · [资源契约](../../docs/architecture/resource-lifecycle.md) |
| H2 三层调度与恢复 | BLOCKED | 历史 B02 窗口与 drawable P95 约 25 ms。B07 Android 独立样本全量提交为 772／830 ms，四个混合样本为 798–830 ms | 继续核对 B02、双端正式配置及有效内容实际呈现。App 阶段时间和窗口读回已分别归档。[B07 分段记录](../../docs/wp/WP11/P0/h2-transfer-profile.md) |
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

- H0/H1-01 基线 Android arm64 Release APK SHA-256 为 `0992fb9db7916634df8e632916f2383bd58781593a7fc2e60236b7856ee2bdc9`。普通 Release、剖析构建和空投影对照见 [基线诊断](../../docs/wp/WP01/P0/production-hardening-diagnostics.md)。本轮生产候选及其它对照按 APK hash 归档。[候选复现](../../docs/wp/WP11/P0/h1-h2-reproduction.md)
- 历史原始双端呈现、压力、长稳、冷态和 B05 保留在 [WP01 证据](../../docs/wp/WP01/P0/evidence/)；对应条目仍按 [前一轮强化汇总](../../docs/releases/architecture-hardening.md) 的覆盖解释。
