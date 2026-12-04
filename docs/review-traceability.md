# Review 追踪

范围为 Skia V3 实施与验收规格 v1.1 的 R01–R12。状态对应已取得的工程证据。**SPECIFIED** 表示契约已定义。**IMPLEMENTED** 表示已有候选实现及可运行用例。**VERIFIED** 要求对应 Review 的适用生产范围（含双端物理真机与发布门槛）全部达到验收。

- **Stage 1–4 代码与双端 Release 模拟器闭环（2026-12-04）**：全工作区 **93/93 测试文件、426/426 Vitest 用例** + 4/4 Python 测试 + **340-worklet Babel 作用域零未绑定全局审计** + 独立消费端 `.tgz` 双端 Expo Hermes 构建 + iOS 27.0 & Android API 36 Release 模拟器验证全部通过；所有实机专属门槛显式延后，因此 R01–R12 均保持 **IMPLEMENTED**（0 项 **VERIFIED**）。

| Review | 规格 | 退出用例 | 当前状态与证据（代码 + 模拟器已闭环部分） | 尚缺证据（真机专属延后项） |
|---|---|---|---|---|
| R01 可靠交互与版本 | §4–5 | REV-01–03 | IMPLEMENTED · [核心版本及多目标仿射链](../packages/core/src/transform-commit.ts)、[多目标链单测](../packages/core/test/multi-target-transform.test.mjs)、[REV-01/02/03 排列回归](../apps/benchmark/test/rev-permutations.test.ts)（覆盖拖拽结束+resize+延迟 ACK、删除重建同 ID 拒绝旧命令及旧 `NativeTextRoute`） | 真实硬件 Surface 重建与跨物理 Surface 延迟下的实机回归 |
| R02 同版本就绪单元 | §4、§10–12 | REV-04 | IMPLEMENTED · [ReadyPresentationUnit](../packages/core/src/presentation.ts)、[单元一致性校验](../packages/react-native/test/quality-and-units.test.ts)、[REV-02+04 §16.9 联合排列](../apps/benchmark/test/rev-permutations.test.ts)、[场景与拖拽](profiles/m1.md) | 图片与字体在真实 GPU 路径异步迟到时的物理呈现/命中/端点一致性 |
| R03 公开扩展与准备屏障 | §6、§13 | REV-05 | IMPLEMENTED · [defineElement](../packages/core/src/define-element.ts)、[plugin](../packages/core/src/plugin.ts)、[外部卡片](../packages/example-card/src/index.tsx)（40/40 单测）、[340-worklet 作用域零未绑定全局审计](../apps/benchmark/test/selection-worklets.test.mjs) | 物理真机 Release 跨 Runtime 安装/卸载屏障与长期运行资源释放 |
| R04 全链路预算 | §5、§9–11 | REV-06/07 | IMPLEMENTED · [队列与拖拽上限](profiles/m1.md)、[M0 队列实验](wp/WP01/P0/acceptance.md)、[P1 组隔离与遮罩](../packages/react-native/test/paint-mask-isolation.test.ts)、双端模拟器 `p1-paint-isolation` 与 B09 | 物理真机 B07 持续过载与 B09 高连接度/深组/多选+组隔离硬件帧预算 |
| R05 生产宿主选择 | §1、§11、§14 | REV-08 | IMPLEMENTED · [ADR-01](adr/ADR-01.md)、[GraphiteView 决策和模拟器对比](profiles/m0.md)、[B01](profiles/b01.md)、[B11](profiles/b11.md) | 完整 60 Hz / 120 Hz / 边界机型双端真机同质量对照与输入-内容因果呈现 |
| R06 受限原位呈现交接 | §10–12 | REV-09 | IMPLEMENTED · [ADR-04](adr/ADR-04.md)、[公开原位编辑器](../packages/react-native/src/native-inplace-editor.tsx)（16/16 单测）、双端 Release 模拟器收敛后 M1/B05 原位交接验证 | 真机逐帧跨通道 pose 连续性、GPU backlog 与真实物理触摸目标实测 |
| R07 物理原始输入 | §7、§12 | REV-10/11 | IMPLEMENTED · [NativeInputEligibility](../packages/core/src/native-input.ts)、[iOS 第二指接管与指针归一化](../packages/react-native/src/touch-session.ts)、[输入单测](../packages/react-native/test/font-registry-and-ios-input.test.ts)、双端模拟器首次点选与屏幕控件 | 物理真机系统取消/第二指、圆角遮挡边缘及实物外设（Apple Pencil/键鼠） |
| R08 逐阶段异常与代际恢复 | §11 | REV-12/13 | IMPLEMENTED · [GPU 非画布退路 UI](../packages/react-native/src/graphite-canvas.tsx)、[10 桶资源总账与释放修复](../packages/react-native/src/resource-ledger.ts)、[25 轮零泄漏单测](../packages/react-native/test/resource-lifecycle-soak.test.ts)、**iOS 27.0 & Android API 36 双端四阶段录制恢复 + 20 轮总账探针 (`live=0/bytes=0/leaked=0`)** | 物理真机驱动丢失（`Skia.gpu.lost`）、不支持 GPU 硬件与 30 min 硬件 E12 重测（关闭历史 Android `FAIL`） |
| R09 草稿与文字边界 | §8、§12 | REV-14/15 | IMPLEMENTED · [EditSession 草稿恢复与 DEFERRED_COMPOSITION](../packages/core/src/text-edit.ts)、[CanvasFontRegistry](../packages/react-native/src/font-registry.ts)、[富文本格式化命令](../packages/core/src/text-spans.ts)、[B11](profiles/b11.md) | 双端物理真机 CJK/Arabic IME 组合输入态、B11 真机字形成本与清晰度 |
| R10 体验、诊断及冷态 | §16 | REV-16/17 | IMPLEMENTED · [ADR-05](adr/ADR-05.md)、[显式 4 态 QualityState](../packages/react-native/src/sdk-image-quality.ts)、[MeasurementCoverage](wp/WP01/P0/measurement-coverage.md)、[B01 冷态输入](profiles/b01.md) | 具名物理机型 B10 5× 独立冷态重置矩阵、输入-内容因果延迟与真机 B07 恢复 |
| R11 发布边界与外部 SDK | §2、§14、§17 | REV-18 | IMPLEMENTED · [ADR-07](adr/ADR-07.md)、[ADR-08](adr/ADR-08.md)、[功能矩阵](feature-parity-matrix.md)、[CanvasProvider + 9 Hooks](../packages/react-native/src/hooks.ts)、独立消费端（−982 行胶水，0 私有导入，iOS/Android `.tgz` Expo 打包均 PASS） | 独立消费应用双端物理真机签名 Release 端到端签收与 WP17.P0/P1 传递许可审计 |
| R12 数值、布局、导出、语义 | §7–8、§13、§16 | REV-19/20 | IMPLEMENTED · [ADR-06](adr/ADR-06.md)、[Floating Origin ±1M](../packages/react-native/test/floating-origin.test.ts)、[Native 导出策略与引脚](../packages/core/test/export-policy-and-contracts.test.mjs)、[公开语义桥](../packages/react-native/src/canvas-semantics.tsx)、双端模拟器 ±1M / 语义抽屉 / PNG `568×440` PASS | 物理真机极端坐标可读性、导出硬件峰值内存与真机 TalkBack/VoiceOver 焦点实测 |

原位编辑、呈现等平台能力以各自 WP 的设备和支持模式为准。当前尚无覆盖整行真机退出范围的 **VERIFIED** 记录。

- R01／R02／R04 增补轻量启动、同队列稀疏及紧凑全量、失败后保持旧版本、安装确认、Android B07 过期基线与丢确认恢复，以及 Stage 1–4 的多目标仿射链、`ReadyPresentationUnit` 与 REV-01/02+04/03 排列回归。[场景交接](architecture/scene-handoff.md) · [B07 分段](wp/WP11/P0/h2-transfer-profile.md)
- R08／R12 增补 10 桶 `CanvasResourceLedger` 全接线、图像/动图/栅格/场景释放修复、双端模拟器四阶段录制恢复与 20 轮总账零泄漏探针、`DefaultGpuUnavailableView`、±1M Floating Origin 与 `exportPolicy`/`AssetPinLedger`。历史真机 E12 Android `FAIL` 保留记录，待物理硬件重测关闭。[生命周期](architecture/resource-lifecycle.md) · [H1 验收](wp/WP11/P0/h1-acceptance.md)
- R10／R11 完成 H3 公共 SDK 架构收敛（`CanvasProvider` + 9 Hooks + `<CanvasView engine={engine}>` + `<Background />` + 公开原位编辑器/语义桥）、外部 Consumer 迁移（0 私有导入）与双端 Expo 打包验证。物理真机呈现与 WP17 签收继续延后。[ADR-08](adr/ADR-08.md) · [H2 真机](wp/WP11/P0/h2-transfer-profile.md)
