# Canvexa 里程碑实施计划

目标是按《RN Infinite Canvas Engine · Skia V3 实施方案与工程验收规范》v1.1 完成 M0–M4。规格文件 SHA-256 为 `44302fc5d765698794c1f27b4934a9962f8feb6172430d2db5be1c2c413f526d`。范围见规格 §2 和 §14，验收采用 §15–§17。

- **当前阶段（2026-12-04）**：Stage 1–4 架构收敛、H1–H2 底层补丁审计与最小化收敛（移除 `saxes@6.0.0.patch` 与 `react-native-worklets@*.patch`，仅保留 `react-native-skia@3.13.1.patch`）、全部 P0（27 项）与 P1（18 项）代码缺口、**99/99 测试文件（492/492 Vitest 用例）**、4/4 Python 测试、340-worklet Babel 作用域零未绑定全局审计、外部消费端 `.tgz` 双端 Expo Hermes 打包，以及双端物理真机关键门槛（**Android 零主动 GC 30 min E12 混合长稳 `PASS` `+15,188 KiB`**、Android B02/B06 FrameTimeline 120 Hz、Android B07 `333.43 ms`、iPhone 18 Pro B02/B06 120 Hz / B05 9 事件交接 / B10 5× 冷启 / 独立 Consumer）已闭环。
- **诚实 Gate 判定（§2.2 / ARC-22）**：尚余 iOS 30 min E12、Android Consumer 真机 USB 安装确认（`INSTALL_FAILED_USER_RESTRICTED`）、profileable `heapprofd` 原生栈归属、多档物理机型矩阵、物理 IME/读屏/外设、真实驱动 `gpu.lost` 与 WP17.P0 传递许可审计，因此 M0–M3 总体 Gate 继续保持 `BLOCKED`（0 `PASS`）。完整逐项台账见 [功能矩阵](../../docs/feature-parity-matrix.md)、[H0–H5 专项台账](hardening.md) 与 [补丁审计表](../../docs/wp/WP11/P0/patch-audit.md)。

| 里程碑 | 状态 | 代码与模拟器闭环 | 待补物理真机与发布签收 |
|---|---|---|---|
| M0 技术准入 | BLOCKED | WP00 审计与冻结配置、双端模拟器四阶段录制恢复、`DefaultGpuUnavailableView`、20 轮总账零泄漏探针已闭环。[WP01](../../docs/wp/WP01/P0/acceptance.md) | 物理机型矩阵 60/120 Hz 呈现与输入因果关联、B10 5× 硬件冷启重置、真实驱动 `gpu.lost` 与 30 min E12 重测 |
| M1 最小纵向闭环 | BLOCKED | 同一公开 SDK 的 `<CanvasProvider>` + `<CanvasView engine={engine}>` + 外部卡片插件 + 连线/拖拽 + 公开原位 `TextInput` + 语义抽屉 + 历史/JSON 已在双端模拟器闭环。[M1](../../docs/profiles/m1.md) | 物理真机 B05 逐帧覆盖连续性、CJK/Arabic 物理 IME 与第二指接管、真机 TalkBack/VoiceOver |
| M2 P0 SDK 发布 | BLOCKED | 27 项 P0 代码与双端模拟器全绿，独立 Consumer 0 私有导入且双端 `.tgz` Expo 打包通过。[P0 清单](../../docs/releases/p0.md) | WP17.P0 独立真机签收、全量 ARC/FUNC/PERF/REV 实机证据及传递原生许可通知审计 |
| M3 P1 编辑创作版 | BLOCKED | 18 项 P1 代码（含位图遮罩/组隔离、公开字体/富文本、iOS 指针/动画打断、显式 4 态质量与媒体总账）与双端模拟器全绿。[P1 清单](../../docs/releases/p1.md) | 依赖 M2 通过后，由 WP17.P1 在物理真机独立签收及复验受影响的 P0 回归 |
| M4 扩展 | 提案已记录，待验收 | 4 项 `SPECIFIED` 独立架构提案（任意原生合成、多视口、协同、超大流式文档）已归档；其余 12 项保持 `NOT_STARTED`。[P2 准入索引](../../docs/releases/p2.md) | M2/M3 签收后按能力独立冻结支持域与真机验收 |

## 当前待闭环工作（物理真机阶段）

代码与模拟器级缺口已清零，现阶段冻结新增业务范围，后续按 [H0–H5 专项台账](hardening.md) 集中关闭物理真机门槛：

| 专项 | 目标与下一份判定证据 |
|---|---|
| H0 / H2 真机呈现与冷态 | 在具名物理机型（iOS Metal / Android Vulkan 1.1+）采集 `MTLDrawable.presentedTime` 与 Perfetto `FrameTimeline` 因果呈现、B02/B06 目标档预算及 B10 5× 独立冷启重置矩阵 |
| H1 资源总账与 30 min 长稳 | 在双端物理真机重跑修复后候选的 B02/B03 20 轮 Native Heap（含 `heapprofd`）与 30 min E12 混合长稳，验证 PSS / `phys_footprint` ≤ max(32 MiB, 10%) 以关闭历史 Android `FAIL` |
| B05 原位编辑与无障碍 | 在双端物理真机采集 B05 跨通道逐帧覆盖、CJK/Arabic 物理 IME、第二指接管、实物外设（Apple Pencil / 键鼠）与 VoiceOver / TalkBack 焦点实测 |
| H3 / H4 / H5 独立签收 | 用同一签名 Release 候选在物理真机运行收敛后的独立 Consumer（`examples/react-native-consumer`），补齐 WP17.P0 传递原生许可审计，按顺序签收 M0–M2 后进入 M3（WP17.P1） |

## 架构收敛与生产强化摘要

- **早期真机诊断基线（保留历史记录）**：早期真机基线 `a2530e4` 观测到 iPhone B02 P95 25.004 ms、Android B07 增量恢复约 390 ms / 全量 772–830 ms，以及 Android 30 min 混合长稳 PSS 净增 123,672 KiB（H1-02 历史为 `FAIL`）。[架构强化汇总](../../docs/releases/architecture-hardening.md) · [H1 验收](../../docs/wp/WP11/P0/h1-acceptance.md) · [H2 传输分段](../../docs/wp/WP11/P0/h2-transfer-profile.md)
- **Stage 1–4 架构收敛与双端 Release 模拟器全绿（2026-12-04）**：完成全部 P0/P1 代码缺口、H3 公共 SDK 收敛（`CanvasProvider` + 9 Hooks + `<CanvasView engine={engine}>` + `<Background />` + 公开原位 `TextInput` Host + `CanvasSemantics` + `defineElement`/`engine.use`/`ElementHandle` + 10 桶 `CanvasResourceLedger` 与泄漏修复 + `DefaultGpuUnavailableView` + Floating Origin ±1M + 显式 4 态 `QualityState` + P1 位图遮罩/组隔离/`CanvasFontRegistry`/iOS 指针与动画打断）、`docs/adr/ADR-01..08.md` 与 `docs/feature-parity-matrix.md`。外部 Consumer 删减 982 净行重复胶水（0 私有导入），iOS/Android `.tgz` Expo Hermes 打包均通过。全工作区 `pnpm test`（**93/93 文件、427/427 用例**）、4/4 Python 测试、**340-worklet Babel 作用域审计（0 未绑定全局）**、`pnpm lint`（含 1000 行门禁）与 `pnpm typecheck` 全绿；iOS 27.0 与 Android API 36 Release 模拟器通过双端四阶段录制恢复、20 轮总账探针（`live=0/bytes=0/disposed=80/leaked=0`）、`DefaultGpuUnavailableView`、P1 遮罩/隔离/PNG `568×440`、±1M Floating Origin 与收敛后 M1/B05 验证。[ADR-07](../../docs/adr/ADR-07.md) · [功能矩阵](../../docs/feature-parity-matrix.md) · [Leafer / xyflow 审计](../../docs/releases/leafer-xyflow-audit.md)
- **双端物理真机全量实测与两项瓶颈攻克（2026-12-04）**：在 iPhone 18 Pro（iOS 27.2.1 Metal）与 Redmi `23049RAD8C`（Android 15 / API 35 Adreno 725 Vulkan）完成同机前后对照。落地空间网格静态 `SkPicture` 合批 + `queryViewIndex` 缓存 + 零分配绘制热循环后，**iPhone B02 5 轮合并 `p95` 从 `25.004 ms` 降至 `8.339 ms`（`p99 = 8.340 ms`、`max = 12.502 ms`、`over25Ms = 0`，全面锁稳 120 Hz）**，且 B01/B06 均稳锁 `8.341 ms`、B05 `dpError = 0.1458 dp`、B10 × 5 冷启与独立 `.tgz` `CanvexaConsumer` 均通过；落地 `decodeCanvasImage` 零跨端 `encoded` 传输、`atlas` 合批与卸载后 `purgeGpuResources` 后，**Android 真机 4 轮 B03 暖态 PSS 从 `+87,223` 降至 `+31,977 KiB`（−63.3%）、`Graphics` 从 `+14,248` 降至 `−4,596 KiB`、B02 暖态 PSS 从 `+40,372` 降至 `+20,272 KiB`（−50.0%）**。尚待 Android 30 min E12 物理长稳重测、独立 Consumer Android 真机安装确认、物理 IME/读屏与 WP17 许可签收，因此 M0–M3 总体 Gate 保持 `BLOCKED`。[真机基线原件](../../docs/wp/WP01/P0/evidence/stage4-device-baseline-8dfb5f7.json) · [修复后真机对照](../../docs/wp/WP01/P0/evidence/stage4-device-after-fix.json)

## 历史迭代日志归档

自 `95c5269` 起至 Stage 1–4 之前的 M0–P1 逐轮实现与模拟器验证明细已归档至 [M0–P1 逐轮迭代验证日志归档](../../docs/archive/milestone-log-m0-p1.md)。
