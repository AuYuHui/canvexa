# H0–H5 架构收敛与生产强化

专项 H0 的开发基线为 `3efac1b67e2c0c8e0e9234242838ea2b1e9b2e25`。H1–H2 本轮基线为 `970620b4e1efaac0105581208c634fb085bc77b0`，生产候选为 `a2530e4b9a47fb6bbca0e63f3bd042fc82b6e042`。Skia V3 实施规范 v1.1 SHA-256 为 `44302fc5d765698794c1f27b4934a9962f8feb6172430d2db5be1c2c413f526d`。锁文件 SHA-256 为 `5d25b887ae0b98b6b31f15826e3b410841cddec067b01865ef40d3a06fb08b28`。范围、设备、质量和阈值使用已有发布清单与 WP00 冻结配置。本阶段冻结新增业务能力，M4 暂停，M2 通过后才进入 H5。[P0 清单](../../docs/releases/p0.md) · [P1 清单](../../docs/releases/p1.md) · [冻结配置](../../docs/wp/WP00/P0/release-profile.md)

| 专项 | 状态 | 基线问题与影响范围 | 下一份判定证据 |
|---|---|---|---|
| H0 基线与观测 | BLOCKED | 已固定提交、规范、锁和旧证据；新增 Android 同进程采集。有效内容与物理输入的双端关联仍缺覆盖 | 用同一运行记录关联 APK、固定负载、设备时钟、实际呈现和输入序列，保存采集配置与原件 |
| H1-01 Android Native Heap | BLOCKED | 历史基线 `a2530e4` B02 二十轮净增 40,952 KiB、B03 二十轮净增 108,585 KiB。Stage 1B 已定位并修复图像/动图/栅格/场景释放泄漏，双端 Release 模拟器 20 轮总账探针通过 (`live=0/bytes=0/leaked=0`) | 在物理真机上重测修复后候选的 B02/B03 20 轮 Native Heap 与 `heapprofd` 析构时点。[H1 证据](../../docs/wp/WP11/P0/h1-acceptance.md) |
| H1-02 资源总账及 30 分钟 | FAIL (real-device retest pending) | 历史基线 `a2530e4` Android 30 分钟 PSS 净增 123,672 KiB（`FAIL`），iOS 连接 `BLOCKED`。Stage 1B/2A 已完成 10 桶全链路 `CanvasResourceLedger` 接线（含录制/栅格/图像/动图/导出/历史/原生宿主/媒体）与释放修复，双端模拟器 20 轮零泄漏通过 | 在双端物理真机重跑 30 分钟 E12 混合长稳，验证 PSS / `phys_footprint` ≤ max(32 MiB, 10%) 后方可关闭历史 `FAIL`。[真机数据](../../docs/wp/WP11/P0/h1-acceptance.md#e12-android-混合长稳) · [资源契约](../../docs/architecture/resource-lifecycle.md) |
| H2 三层调度与恢复 | BLOCKED | 历史 B02 真机 P95 约 25 ms；B07 Android 全量提交 772–830 ms。Stage 1B/4 已落地显式 4 态 `QualityState`、`ReadyPresentationUnit`、`DefaultGpuUnavailableView`、Floating Origin ±1M 及 iOS/Android 双端模拟器四阶段录制恢复 | 在双端物理真机核对 B02/B06 呈现间隔、有效内容因果关联与真实驱动丢失恢复。[B07 分段记录](../../docs/wp/WP11/P0/h2-transfer-profile.md) |
| H3 Canvas Runtime | BLOCKED (code & simulator DONE; real-device pending) | Stage 1–4 已完成代码与模拟器收敛：`CanvasProvider` + 9 个 §13.1 Hooks + 全功能 `<CanvasView engine={engine}>` + `<Background />` + 公开原位编辑器与语义桥；`examples/react-native-consumer` 删减 982 净行胶水（0 私有导入，双端 `.tgz` Expo 打包 PASS）；Benchmark 委托至 SDK；93 文件 426 项测试 + 340-worklet 审计全绿 | 在双端物理真机运行收敛后的独立 Consumer Release 构建，完成 E09/M1/REV-18 物理机终验。[ADR-08](../../docs/adr/ADR-08.md) · [接口契约](../../docs/architecture/canvas-runtime.md) |
| H4 M0／M1／M2 独立签收 | BLOCKED | 代码缺口与双端 Release 模拟器回归已全部清零，治理文档 `docs/adr/ADR-01..08.md` 与 `docs/feature-parity-matrix.md` 已齐备；全部实机专属门槛延后 | 物理机型矩阵就绪后，用同一签名 Release 候选关闭实机呈现、E12 长稳、B05 逐帧/IME、B10 5× 冷启与 WP17.P0 传递许可签收 |
| H5 P1／M3 | BLOCKED | 全部 18 项 P1 代码（含位图遮罩/组隔离、公开字体/富文本、iOS 指针/动画打断、显式 4 态质量与媒体总账）与双端模拟器验证已完成；依赖 M2 与真机签收 | 使用既定 P1 清单与受影响的 P0 回归，在物理真机独立签收 WP17.P1 |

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
