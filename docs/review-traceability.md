# Review 追踪

范围为 Skia V3 实施与验收规格 v1.1 的 R01–R12。状态对应已取得的工程证据。**SPECIFIED** 表示契约已定义。**IMPLEMENTED** 表示已有候选实现及可运行用例。**VERIFIED** 要求对应 Review 的适用生产范围全部达到验收。每行的候选证据给出已覆盖的部分。

| Review | 规格 | 退出用例 | 当前状态与证据 | 尚缺证据 |
|---|---|---|---|---|
| R01 可靠交互与版本 | §4–5 | REV-01–03 | IMPLEMENTED · [核心版本及事务](../packages/core/src/engine.ts)、[连续拖拽用例](../apps/benchmark/test/sdk-drag.test.ts) | Resize 中的发布及真实 Surface 代际回归，旧 Native 回调进真实 SDK 的证据 |
| R02 同版本就绪单元 | §4、§10–12 | REV-04 | IMPLEMENTED · [外部 SDK 迟到度量测试](../packages/example-card/test/public-sdk.test.mjs)、[场景与拖拽](profiles/m1.md) | 图片和字体在真实 GPU 路径迟到时的视觉／定位／命中／端点一致性 |
| R03 公开扩展与准备屏障 | §6、§13 | REV-05 | IMPLEMENTED · [外部卡片](../packages/example-card/src/index.ts)、[运行域与定义候选](../packages/core/src/registry.ts) | 跨 Runtime 安装和卸载屏障，非法捕获诊断，旧资源与异常释放 |
| R04 全链路预算 | §5、§9–11 | REV-06/07 | IMPLEMENTED · [队列与拖拽上限](profiles/m1.md)、[M0 队列实验](wp/WP01/P0/acceptance.md) | 数量／字节／年龄统一预算，全链路压测与 B09 高连接度、深组、多选 |
| R05 生产宿主选择 | §1、§11、§14 | REV-08 | IMPLEMENTED · [GraphiteView 决策和模拟器对比](profiles/m0.md)、[B01](profiles/b01.md)、[B11](profiles/b11.md) | 同质量双端真机对比，UI、producer、真实呈现、输入及内存分布 |
| R06 受限原位呈现交接 | §10–12 | REV-09 | IMPLEMENTED · [M1 TextInput 与覆盖试验](profiles/m1.md) | 可执行且带版本标识的交接信号，物理触摸目标、pose 和 backlog 的逐帧证据 |
| R07 物理原始输入 | §7、§12 | REV-10/11 | IMPLEMENTED · [原位输入用例](profiles/m1.md) | 双端模拟器首次点击已验证；仍缺真机系统取消／第二指、遮挡边缘及 ScrollView／Slider／Button 的物理目标 |
| R08 逐阶段异常与代际恢复 | §11 | REV-12/13 | IMPLEMENTED · [GraphiteView Worklet](../apps/benchmark/src/hosts/graphite-host.tsx)、[WP01 证据](wp/WP01/P0/acceptance.md) | 驱动断开和实际提交结果不明时的双端证据，资源引用账本与前后台/重挂交错 |
| R09 草稿与文字边界 | §8、§12 | REV-14/15 | IMPLEMENTED · [草稿与旧路由逻辑](../packages/core/src/text-edit.ts)、[B11](profiles/b11.md) | 双端真机组合输入状态、外部更新／历史争用、字形成本与清晰度 |
| R10 体验、诊断及冷态 | §16 | REV-16/17 | IMPLEMENTED · [MeasurementCoverage](wp/WP01/P0/measurement-coverage.md)、[B01 冷态输入](profiles/b01.md) | 具名设备独立重置、实际输入与内容因果映射，B07 压力解除恢复 |
| R11 发布边界与外部 SDK | §2、§14、§17 | REV-18 | IMPLEMENTED · [P0](releases/p0.md)、[P1](releases/p1.md)、[公共 ESM 入口测试](../packages/example-card/test/public-sdk.test.mjs) | 独立消费应用的双端 Release，完整 M1 纵向验证及分版本生产门槛 |
| R12 数值、布局、导出、语义 | §7–8、§13、§16 | REV-19/20 | IMPLEMENTED · [仿射与重建逻辑](../packages/core/test/core.test.mjs) | 极端数值域的运行证据、布局编辑事务、导出快照与资源 pin、真实读屏焦点 |

原位编辑、呈现等平台能力以各自 WP 的设备和支持模式为准。当前尚无覆盖整行退出范围的 VERIFIED 记录。

- R01／R02／R04 增补轻量启动、同队列稀疏及紧凑全量、失败后保持旧版本、安装确认，以及 Android B07 过期基线与丢确认恢复。实际呈现及既定全链路退出条件继续核对。[场景交接](architecture/scene-handoff.md) · [B07 分段](wp/WP11/P0/h2-transfer-profile.md)
- R08／R12 增补应用层场景、Picture、图像和冻结导出 pin 的持有与退出用例。驱动释放、原生宿主与历史快照等联合账本仍不完整。[生命周期](architecture/resource-lifecycle.md) · [H1 验收](wp/WP11/P0/h1-acceptance.md)
- R10／R11 已复验 Android B07 分段及目标窗口读回、独立 Android Release 归档消费和真机默认 CanvasView 同进程生命周期。受控 CanvasView 保存重载已由模拟器复验。双端实际有效帧继续按 REV-17/18 验收。[H1 独立消费](wp/WP11/P0/h1-acceptance.md) · [H2 真机](wp/WP11/P0/h2-transfer-profile.md)
