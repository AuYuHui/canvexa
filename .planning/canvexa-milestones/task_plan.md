# Canvexa 里程碑实施计划

目标是按《RN Infinite Canvas Engine · Skia V3 实施方案与工程验收规范》v1.1 完成 M0–M4。规格文件 SHA-256 为 `44302fc5d765698794c1f27b4934a9962f8feb6172430d2db5be1c2c413f526d`。范围见规格 §2 和 §14，验收采用 §15–§17。各工作包的候选实现可以提前推进，受影响的平台能力通过依赖验收后再纳入正式集成。

| 里程碑 | 状态 | 交付与退出证据 |
|---|---|---|
| M0 技术准入 | BLOCKED | WP0 锁定审计、清单及验证配置。WP1 用同负载在双端真机比较宿主，验证输入、合成、安装、呈现、恢复和冷态。现有选型和模拟器证据见 [WP01](../../docs/wp/WP01/P0/acceptance.md)。 |
| M1 最小纵向闭环 | BLOCKED | 同一公开 SDK 的外部 Composite 卡片、端口连线、拖拽、相机、原位文本、历史和 JSON；验证连续交互、延迟回执、旧路由回调及迟到资源。现有可运行切片和 iPhone 证据见 [M1](../../docs/profiles/m1.md)。 |
| M2 P0 SDK 发布 | 待验收 | P0 全量能力、独立 release 消费应用及全部适用 ARC/FUNC/PERF/REV，由 WP17.P0 签收。 |
| M3 P1 编辑创作版 | 待验收 | P1 全量能力、受影响的 P0 回归及 WP17.P1 独立签收。 |
| M4 扩展 | 待验收 | 任意合成、多视口、协同和超大规模各有独立提案、支持范围与准入证据。 |

## 当前并行工作

| 工作 | 可推进的交付 | 集成依赖和下一份证据 |
|---|---|---|
| WP0 范围与审计 | 按 Feature ID 追踪 P0/P1 范围，核对已锁定的依赖和证据缺口 | 补齐逐项上游 SHA/许可、具名设备、固定 fixture/质量和预算；生产范围见 [P0](../../docs/releases/p0.md) 与 [P1](../../docs/releases/p1.md)。 |
| WP1 真机验收 | 核对 GraphiteView 的真实呈现及输入、分阶段恢复的可观测入口。iPhone 默认场景已有性能基线 | Android 真机和 iOS 各目标档位，形成 MeasurementCoverage，验证与内容版本绑定的原位退出信号及资源代际。 |
| WP2/3/4/5/6/9/15/16 M1 | 保留既有 UI Worklet 拖拽和公开协议，补固定 fixture、乱序/旧代际/迟到资源用例 | M0 对应平台能力及双端 Release 的同一 SDK 场景；证明单一 Document、事务消账和一致场景。 |
| WP7/13 M1 | 接入文本会话；验证草稿、取消、明确完成输入后的单次提交和旧回调失效 | 原位进入/退出和原始触摸接线依赖 WP1 的呈现及物理接线。任何候选实现按平台分别采集 IME、焦点和呈现版本证据。 |
| 后续的独立工作 | WP8/10/12/14 可先整理公开契约和依赖；WP15 可推进离线输入验证和格式设计 | 完整编辑、吸附、动画、导出和发布按规格 §14.2 的对应子项集成，复验共享版本协议。 |

## 当前记录

- 工作起点为 `95c5269`。工作树已有 M1 文本编辑的进行中改动，当前轮次将其与 WP0 文档以及平台 API 核对分开。原位退出不能用 `pendingFrames` 或 submit 回调证明已呈现。
- 里程碑状态随对应源码、可复现用例和设备证据更新。未测试的设备档位、输入模式、源代码审计和冻结预算保留为待验收事项。

- B01 固定负载接进 Benchmark，Android API 36 Release 已验证双宿主同姿态 0 像素差及各一次 25 s 回放。Vitest 23 项、lint、类型检查通过。见 [B01](../../docs/profiles/b01.md)。
- [WP1 MeasurementCoverage](../../docs/wp/WP01/P0/measurement-coverage.md) 复核锁定实现，确认队列清空仍可能包含被丢弃的录制。正式交接要求持有与目标场景关联的呈现证据。
- M1 工作树候选在同一 Android Release APK 中，通过 Edit source label → 写入测试文本 → Done 提交到 Revision 2；退出后再次 Edit 和 Undo 无效果，Revision 保持 2。重新进入 SDK 的独立会话可取消草稿、保留原标签并重新打开编辑。并行改动为 publication 加了去重。Android Release APK `06a038bb558742ef0fd53a13f84ef0d731223633e6e4725b2dda885593c376af` 复验提交后能重开、取消保留已提交文本、Undo／Redo 以及 JSON 重载均通过，最终保持 Revision 4。正式原位退出、实际 IME、旧路由交接仍待真机验证。
- WP0 建立 [P1 清单](../../docs/releases/p1.md)，登记 18 项能力及 M3 前置、P0 回归与 WP17.P1 证据。B11 固定混排已运行于 Android Release 两个宿主，初始 0 像素差，双端均执行三次双指缩放。下一份 B11 证据是具名真机上的实际呈现、输入和字形成本。见 [B11 结果](../../docs/profiles/b11.md)。
- WP1 已补齐四个 Graphite 录制调用边界的异常注入，Android Release 模拟器每次重挂后的画布均 0 像素差。实测 Android FrameTimeline 可覆盖两宿主的应用窗口，仍缺内部画布的内容版本和真实触摸关联。见 [WP01](../../docs/wp/WP01/P0/acceptance.md) 和 [测量覆盖](../../docs/wp/WP01/P0/measurement-coverage.md)。WP0 增补 [R01–R12 追踪](../../docs/review-traceability.md)。
- WP1 Android 探针已在 Release 模拟器将 Graphite 标记与 TextureView、App 窗口缓冲关联，初始、文本提交、JSON 重载三个版本共六次通过。下一份关键证据是对应场景的实际显示与原位交接，需同时关联 Surface/GPU 代际与路由。见 [版本读回](../../docs/wp/WP01/P0/measurement-coverage.md#android-场景版本读回)。
- M1 的直接画布点选与初始焦点已在双端 Release 模拟器验证。见 [M1 首次点选](../../docs/profiles/m1.md#画布首次点选回归)。
- 双端 Release 模拟器的窗口探针已读到初始、提交及重载三个 Graphite 场景版本。Benchmark 在 Done 后等待目标场景和当前编辑路由匹配，再移除覆盖。iOS 同轮通过取消、撤销、重做和重载。M0/M1 真机门槛保留，下一份证据须关联实际呈现、目标版本及 Surface/GPU 代际。见 [双端模拟器原位退出](../../docs/wp/WP01/P0/measurement-coverage.md#双端模拟器原位退出)。
- WP9 在公开 SDK 交付连接查询和重接事务候选。双端 Release 模拟器复验拖拽连线，离线安装后的两个包复验重接、撤销和重载。WP1 核对了锁定 Skia 与 Dawn 的换链纹理及 drawable 入口，仍需原生探针验证同一 drawable 的内容与实际呈现。见 [连接索引回归](../../docs/profiles/m1.md#连接索引回归)和 [真机原位交接信号](../../docs/wp/WP01/P0/measurement-coverage.md#真机原位交接信号)。
- WP9 的四种内置路由已接入 SDK 命中、投影和 Benchmark 绘制，双端 Release 模拟器已复验路由切换、拖拽、撤销及重载。见 [连线路由回归](../../docs/profiles/m1.md#连线路由回归)。
- WP1 的 iOS 原生诊断已在模拟器从 Graphite 当次换链纹理读回三个场景版本。签名 Release 修正启动前台等待后，iPhone 两次启动均匹配初始场景同一 drawable 中的标记与实际呈现，获取至呈现为 23.34–24.95 ms。文本交接和代际变化仍待真机验证。见 [Metal 探针记录](../../docs/wp/WP01/P0/measurement-coverage.md#metal-换链纹理与-drawable-探针)。
- WP9 的标签及端点箭头已进入公开 SDK 投影与命中，Benchmark 双端 Release 复验了点选高亮、拖拽跟随、撤销及重载。见 [标签、箭头与点选回归](../../docs/profiles/m1.md#标签箭头与点选回归)。
- WP9 重接命令复用有界账本和场景发布回执，双端 Release 模拟器复验两端跨组重接、取消、撤销、重做和重载。Android 使用原始触摸事件验证候选提示及取消恢复。重接仍需验证真机终止事件和选择的无障碍接入。见 [拖拽重接回归](../../docs/profiles/m1.md#拖拽重接回归)。
- B09 高连接度与深层分组的九档场景已在双端 Release 模拟器完成预览录制与诊断，重算和复用计数均符合依赖集合。多选档、正式支持范围和真机呈现待验。见 [B09 拓扑交互](../../docs/profiles/b09.md)。
