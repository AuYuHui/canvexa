# H0–H5 架构收敛与生产强化

专项 H0 的开发基线为 `3efac1b67e2c0c8e0e9234242838ea2b1e9b2e25`。H1–H2 本轮对照基线为 `4e215dd728b7f2f5670c9d8d8c686e9ad343bc77`，补丁审计输入候选为 `1bfe5c4d08416af25a8e2c30e2c755dfbc45fca9`。Skia V3 实施规范 v1.1 SHA-256 为 `44302fc5d765698794c1f27b4934a9962f8feb6172430d2db5be1c2c413f526d`。收敛后锁文件 SHA-256 为 `9c54ce929ea854f7fef9828629b538f817a90defa6dabc7d0fee75fcf80c5b65`（已移除 `saxes@6.0.0.patch` 与 `react-native-worklets@*.patch`，仅保留 `patches/react-native-skia@3.13.1.patch`）。范围、设备、质量和阈值使用已有发布清单与 WP00 冻结配置。本阶段冻结新增业务能力，M4 暂停，M2 通过后才进入 H5。[P0 清单](../../docs/releases/p0.md) · [P1 清单](../../docs/releases/p1.md) · [冻结配置](../../docs/wp/WP00/P0/release-profile.md) · [补丁审计](../../docs/wp/WP11/P0/patch-audit.md)

| 专项 | 状态 | 基线问题与影响范围 | 下一份判定证据 |
|---|---|---|---|
| H0 基线与观测 | BLOCKED | 已固定提交、规范、锁和旧证据；新增 Android 同进程采集与双端 FrameTimeline / Metal Drawable 实测。端到端物理触控输入至有效内容呈现的逐帧因果关联仍缺覆盖 | 用同一运行记录关联 APK、固定负载、设备时钟、实际呈现和物理输入序列，保存采集配置与原件 |
| H1-01 Android Native Heap & 补丁隔离 | PASS (Android memory) / BLOCKED (heapprofd stacks) | 2026-12-04 真机同机完成 H1-03C A/B/C/D 补丁隔离与 20 轮复测（Redmi `23049RAD8C`）：升级官方 `worklets@0.14.1`（PR `#10854`）+ SDK 治理收敛后，Candidate D B02 20 轮暖态 `Alloc +2,271 KiB / PSS +21,319 KiB ≤ 32 MiB`、B03 20 轮 `Alloc +3,044 KiB`（后 8 轮平台 `−1,821 KiB`）、B11 10× 重排 `Alloc −1,244 / PSS −1,112 KiB`；A→C 隔离证实 66 行 Skia 资源补丁降低 B03 PSS `−8,177 KiB`；常规 Release 无 `profileable` 且 `/proc/<pid>/smaps_rollup` 受 SELinux 拦截 | 单独构建 `profileable` Release 复跑 B03 采集 `heapprofd` 原生栈以补齐最终归因。[补丁审计](../../docs/wp/WP11/P0/patch-audit.md) · [H1 证据](../../docs/wp/WP11/P0/h1-acceptance.md) · [原始汇总](../../docs/wp/WP11/P0/evidence/h1-h2-patch-audit-evidence.json) |
| H1-02 资源总账及 30 分钟 | PASS (Android) / BLOCKED (iOS E12) | **历史 Android 30 min E12 `FAIL`（`+123,672 KiB`）已正式关闭**：Redmi `23049RAD8C` 使用 Candidate C（纯官方 `worklets@0.14.1` + 66 行 Skia 资源补丁，**零主动 GC**，同进程 PID `19352`，9 轮混合负载 31.00 min）暖态基线 `352,414 KiB` → 最终静置 `367,602 KiB`，**暖态 PSS 净增 `+15,188 KiB`（`+14.83 MiB` ≤ `max(32 MiB, 10%)`），Lap 2→9 变化 `−5,154 KiB`，峰值 `391,082 KiB`（较历史 `698 MiB` 下降 `307 MiB`），`Graphics +980 KiB`**；额外 OS `RUNNING_CRITICAL` 压力诊断进一步回收 `Native Alloc −29,051 KiB` | 在 iOS 物理真机补齐 30 分钟 `phys_footprint` E12 自动化长稳以关闭双端总账门槛。[真机数据](../../docs/wp/WP11/P0/h1-acceptance.md#e12-android-混合长稳) · [资源契约](../../docs/architecture/resource-lifecycle.md) |
| H2 三层调度与恢复 | PASS (iOS & Android B02/B06/B07) / BLOCKED (causal input & gpu.lost) | 2026-12-04 双端物理真机全量复测（含静态合批效应/遮罩/跨格拖拽/增量修复）：**iPhone 18 Pro** B02 5× `p95 = 8.340–8.341 ms / p99 = 8.342 ms / over25Ms = 0`、B06 p1/p2 `p95 = 8.340–8.341 ms`、B05 9 事件交接 `0.1458 dp`、B10 5× 冷启 `488–511 ms` / 首次效果 `78–93 ms`；**Redmi `23049RAD8C`** SurfaceFlinger FrameTimeline B02 `p50 = 8.409 / p95 = 8.436 / p99 = 16.823 ms / jank = 0`、B06 `p95 = 8.425 / p99 = 8.439 / max = 8.553 ms / 0.00% miss`，B07 过期增量全量恢复降至 **`333.43 ms`**（较历史 `772–830 ms` 提速 >2×） | 补齐双端物理触控输入至有效画面呈现的端到端因果关联、60 Hz/边界机型覆盖与真实驱动 `gpu.lost` 恢复。[B07 与双端帧数据](../../docs/wp/WP11/P0/h2-transfer-profile.md) · [原始汇总](../../docs/wp/WP11/P0/evidence/h1-h2-patch-audit-evidence.json) |
| H3 Canvas Runtime | BLOCKED (iOS physical & Android emulator PASS; Android physical install pending) | 独立 `.tgz` Consumer（0 补丁、0 私有导入）完成 iOS 1,512 模块 / Android 1,511 模块 Expo Hermes 打包，**iPhone 18 Pro 真机安装启动通过（PID 16132）**，**Android `emulator-5554` Release APK 冷启与富文本/导出/重载/切换路由全动作 0 错误通过（`Rev 4 · Gen 3`）**；Redmi `6b4e762` 首次安装新包名 `dev.canvexa.consumer` 受设备端 USB 安全确认拦截（`INSTALL_FAILED_USER_RESTRICTED`） | 机主在 Redmi 真机确认 USB 安装权限后补跑物理真机独立 Consumer 端到端终验。[ADR-08](../../docs/adr/ADR-08.md) · [接口契约](../../docs/architecture/canvas-runtime.md) |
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
