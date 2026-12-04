# Canvexa 里程碑实施计划

目标是按《RN Infinite Canvas Engine · Skia V3 实施方案与工程验收规范》v1.1 完成 M0–M4。规格文件 SHA-256 为 `44302fc5d765698794c1f27b4934a9962f8feb6172430d2db5be1c2c413f526d`。范围见规格 §2 和 §14，验收采用 §15–§17。各工作包的候选实现可以提前推进，受影响的平台能力通过依赖验收后再纳入正式集成。

| 里程碑 | 状态 | 交付与退出证据 |
|---|---|---|
| M0 技术准入 | BLOCKED | WP0 锁定审计、清单及验证配置。WP1 用同负载在双端真机比较宿主，验证输入、合成、安装、呈现、恢复和冷态。现有选型和模拟器证据见 [WP01](../../docs/wp/WP01/P0/acceptance.md)。 |
| M1 最小纵向闭环 | BLOCKED | 同一公开 SDK 的外部 Composite 卡片、端口连线、拖拽、相机、原位文本、历史和 JSON；验证连续交互、延迟回执、旧路由回调及迟到资源。现有可运行切片和 iPhone 证据见 [M1](../../docs/profiles/m1.md)。 |
| M2 P0 SDK 发布 | BLOCKED | P0 全量能力、独立 release 消费应用及全部适用 ARC/FUNC/PERF/REV，由 WP17.P0 签收。 |
| M3 P1 编辑创作版 | 待验收 | P1 全量能力、受影响的 P0 回归及 WP17.P1 独立签收。 |
| M4 扩展 | 提案已记录，待验收 | 任意合成、多视口、协同和超大规模的候选范围、依赖和证据要求见 [P2 准入索引](../../docs/releases/p2.md)。 |

## 当前并行工作

架构收敛从 `3efac1b6` 起按 [H0–H5 专项台账](hardening.md) 执行。当前优先 H0 和 H1-01，同时推进帧性能诊断和 Canvas Runtime 接口设计。

| 工作 | 可推进的交付 | 集成依赖和下一份证据 |
|---|---|---|
| WP0 范围与审计 | 已登记上游 SHA、文件、许可、Skia 补丁和设备预算。固定 B02/B06 的公开 SDK 负载及相机路径 | 继续签收设备边界、B05/B10、质量包络、实际资源及分发通知。[WP00 源码与配置](../../docs/wp/WP00/P0/acceptance.md) |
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
- WP4 已在公开 Registry 补齐 Ellipse、Arc、Line、Path、Polygon。与既有 Rect 同场的双端 Release 样本通过颜色、复合路径命中、拖动、历史和 JSON 重载检查。见 [P0 标准图元](../../docs/profiles/standard-shapes.md)。
- WP4 的 Frame、Box 与局部矩形裁剪已进入公开场景投影。双端 Release Simulator 验证嵌套裁剪、JS 阻塞期间的预览与提交一致、隐藏端口手柄和历史回归。其余 P0 样式继续验收。见 [Frame 和 Box](../../docs/profiles/containers.md)。
- WP4 的矩形独立圆角、路径虚线和继承透明度已在双端 Release 模拟器验证绘制、命中、历史与重载。样式性能档仍待验收。见 [P0 绘制样式](../../docs/profiles/paint-styles.md)。
- WP4/WP11 的图片填充与异步加载已在双端 Release 模拟器验证缩略图、稳定占位、替换、删除和重载。HTTPS 真机及 B03 规模下的资源峰值仍待验收。见 [图片填充和加载](../../docs/profiles/image-assets.md)。
- WP6/WP11 的 B03 固定场景已归档 10,000 元素和 100 张不同的 256 × 144 JPEG。双端初始均录制 290 个候选及全部图片，较大幅度缩放中可见图片为 64–100，场景版本保持 1。RSS 已记录，实际呈现与 GPU 纹理峰值待验。见 [B03 图片负载](../../docs/profiles/b03.md)。
- WP4/WP11 的 B03 图片 LOD 已在双端 Release 模拟器验证两轮阈值跨越与滞回。Android 和 iOS 每轮分别切换 12 和 16 张图片，样本无占位，恢复适配视口后画布像素与起始一致。见 [B03 图片 LOD](../../docs/profiles/b03-lod.md)。
- WP1/WP7 将 iPhone 原位编辑候选退出接到同一 drawable 的标记与实际呈现回调。两次签名 Release 诊断均在 TextInput 获得焦点后提交到 `2:2`，匹配 route 1 后移除覆盖。真实触摸与 IME、逐帧连续性、Android 真机和 GPU／Surface 代际切换待验。见 [iPhone 原位退出](../../docs/wp/WP01/P0/measurement-coverage.md#iphone-原位文本退出)。
- WP6/WP10 在公开 SDK 加入投影边界查询及相机适配，并在 Benchmark 接入 Fit All、Fit Selection、Zoom to Element 和世界网格。双端 Release 模拟器完成三项操作和网格开关，均保持文档版本 1，关闭网格后恢复到相同画面。见 [相机控制](../../docs/profiles/camera-controls.md)。
- WP8 在公开事务加入同父分组和无损解组。双端 Release 模拟器验证多选、整组拖动、解组、撤销重做和 JSON 重载，分组前后画面相同，拖动后的画面在解组和回放中保持。见 [分组记录](../../docs/profiles/grouping.md)。
- WP8 在公开事务加入子树复制与批量删除。双端 Release 模拟器验证复制内部连线、删除并撤销、重载后拖动副本，原连线采样区域像素保持一致。见 [复制和删除](../../docs/profiles/duplicate-delete.md)。
- WP8 加入持久化锁定与旧编辑代际撤销。双端 Release 模拟器验证继承锁定、防止拖动、重接手柄、撤销重做和重载。真机上活跃原生编辑器收到外部锁定后的交接时序仍待验。见 [锁定](../../docs/profiles/locking.md)。
- WP8 加入框选和原子多选变换。双端 Release 模拟器通过三元素框选、JS 阻塞预览、一次提交、缩放、旋转、翻转、撤销与重载。真机、B09 多选负载和正式性能仍待验。见 [框选与多选变换](../../docs/profiles/selection-transform.md)。
- WP8/12 加入移动和缩放共用的网格／边缘吸附求解器。双端 Release 模拟器复验吸附坐标、JS 阻塞预览、撤销、重做和重载。B04 组合负载、真机与正式性能仍待验。见 [网格和边缘吸附](../../docs/profiles/selection-transform.md#网格和边缘吸附)。
- WP6/8/12 的 B04 固定 1,000 元素已在双端 Release 模拟器复验，覆盖 100 项框选、吸附、变换、历史和重载。修正固定祖先裁剪导致的控制点跳变，两端移动预览与提交均 0 像素差，每次预览重算 10 条关联连线并复用 10 条固定连线。真机与正式预算待验。见 [B04 编辑负载](../../docs/profiles/b04.md)。
- WP6/8/9 的 B09 增补同一 1,015 元素、256 条曲线下的 1／100／500 项选择档。双端 Release 模拟器复验关联路径、撤销重做、重载与 500 项的 JS 阻塞预览。Android 补测仍有背压跳过，正式真机预算待验。见 [B09 多选](../../docs/profiles/b09.md#多选模拟器结果)。
- WP12 交付逐轴绝对定位与父级锚点。双端 Release 模拟器复验拖动偏移、父框尺寸变化、应用布局、撤销与重载，提交前后预览 0 像素差。逻辑测试覆盖迟到度量、重挂载和失效。见 [基础布局](../../docs/profiles/layout.md)。
- WP15 接入公开导出快照和可取消作业。双端 Release 模拟器生成区域 PNG 与元素 JPEG，验证替换、删除及撤销期间的旧资产版本、重复字节、占位、超时和取消。Native fallback、真机资源峰值与完整账本待验。见 [导出验证](../../docs/profiles/export.md)。
- WP6/14 接入同一 Camera 的焦点缩放、惯性与程序化过渡。双端 Release 模拟器复验适配落点、JS 阻塞惯性和触摸接管，Android 复验后台停止、编辑接管和减少动态效果。具名真机呈现待验。见 [相机运动](../../docs/profiles/camera-controls.md#wp14-惯性与程序化过渡)。
- WP14 将元素动画接入选区变换预览和事务。双端 Release 模拟器验证单次提交及撤销后 0 像素差，Android 复验从可见矩阵接管、取消、后台、新命令和减少动态效果。iOS 中途打断、真机及正式帧预算待验。见 [元素动画](../../docs/profiles/selection-transform.md#wp14-元素变换动画)。
- WP4/13 将固定框多行排版和独立系统编辑接入标准文本。双端 Release 模拟器复验中英文、样式、单次提交、取消、历史和重载。真机输入法、完整字体支持域和冷态性能待验。见 [多行文本](../../docs/profiles/text-paragraphs.md)。
- WP7/16 接入公开语义投影、单节点浏览器及系统编辑。Android Release 模拟器启用 TalkBack 验证动作和焦点恢复，B03 确认单节点上限。iOS Release 模拟器验证无障碍树与焦点请求，VoiceOver 真机及原位控件切换待验。见 [画布元素语义](../../docs/profiles/canvas-semantics.md)。
- WP3/5/16 接入外部 Composite JSX、稳定视觉键和区域动作。双端 Release 模拟器验证改标题只重建一个子 Picture，JS 阻塞时继续预览拖动和连线。打包产物通过仓库外 TypeScript 消费检查。见 [Composite JSX](../../docs/profiles/composite-jsx.md)。
- WP3 接入外部定义候选与 UI 安装确认。双端 Release 模拟器复验定义、端口与命中区切换，ABI 拒绝前后画面 0 像素差。逻辑测试验证迟到回执和 Schema 历史迁移。可执行 Worklet 扩展、Native adapter 与真机呈现待验。见 [定义热更新](../../docs/profiles/definition-installation.md)。
- WP16 提取公共 React Native Graphite 宿主，将 Core、外部 Composite 卡片和 React Native 宿主归档装到仓库外的应用。双端 Release 模拟器通过点选、拖动及连线更新、文本提交和取消、历史、JSON、两轮注销／注册以及 v1 迁移。见 [独立 Release 应用](../../docs/profiles/release-consumer.md)。
- WP3/16 提取公共 UI 安装确认。独立应用双端 Release 模拟器通过预编译定义热替换、切换前后拒绝错误 ABI、命中与连线更新、切回、重载和重新注册。可执行 Worklet、Native adapter、Tool／Command／Route 扩展及真机仍待验。见 [热替换原始证据](../../docs/wp/WP16/P0/evidence/definition-hot-swap.json)。
- WP3/16 加入外部可执行 UI 命中程序。独立应用双端 Release 模拟器验证普通 JS 捕获拒绝、匹配回执后发布、作者 JS 阻塞 7 秒时 UI 独立显示选框、异常及超预算回退、重载和卸载。其他可执行 ABI、Native adapter、Tool／Command／Route 扩展和双端真机仍待验。见 [UI Worklet 命中程序](../../docs/profiles/runtime-hit.md)。
- WP3/7/16 加入公共屏幕 Native adapter。仓库外第三方控件在双端 Release 模拟器完成区域拒绝、真实焦点、失焦保留草稿、取消、一次事务提交、Scene 应用后关闭、撤销重做、重载和注销／注册。亦验证同一外部定义使用可执行命中与 Native 输入。原位交接、其他控件和双端真机仍待验。见 [外部 Native adapter](../../docs/profiles/native-screen-input.md)。
- WP3/16 加入公共 Tool、Command 与声明式输入 Route。外部 tap 工具和工具栏在独立双端 Release 模拟器走同一事务路径，复验空输入、注销恢复选择、重新注册、重载及与可执行命中和 Native adapter 的组合。自动测试验证旧版本、重复序列和失败回滚。复杂工具、连接器自定义路径及双端真机待验。见 [外部 Tool、Command 和输入 Route](../../docs/profiles/tool-command-route.md)。
- WP9 推进 P1 连接器路径。公开 API 注册有界折线及二次／三次曲线，单边可覆盖控制点。独立双端 Release 模拟器验证卸载直线回退、拖拽和重接在 JS 阻塞期间的预览、历史及 JSON；按下时保存重接手柄归属，放开时验证当前端口。控制点交互、复杂路由与真机性能待验。见 [外部连接器路由](../../docs/profiles/connector-route-extensions.md)。
- WP10/16 在公共 React Native 包加入 Controls、Toolbar 和 Portal。独立双端 Release 模拟器复验共用相机、命令入口和文档历史，以及 JS 阻塞时世界锚点随拖动预览更新。真机和正式发布验收待补。见 [画布控件与浮层](../../docs/profiles/canvas-widgets.md)。
- WP7/16 将 ScrollView、Slider、TextInput 和 Button 接入同一个公共屏幕面板。独立双端 Release 模拟器验证原始触摸、两指同时接触、按下后移出、取消以及一次提交后的 UI Scene 应用、历史和重载。真实设备和原位能力待验。见 [原生屏幕控件](../../docs/profiles/native-screen-controls.md)。
- WP6/7/16 加入公共触摸会话和长按路由。独立双端 Release 模拟器验证移出视口后提交、重接、双指缩放、背景平移及 JS 阻塞预览。Android 另通过系统 MotionEvent 验证顺序第二指接管和系统取消。iOS 顺序接管、真机和完整验收待补。见 [画布触摸会话](../../docs/profiles/canvas-touch.md)。
- WP12.P1 加入公共 Flex、Wrap、Grid、Padding、Gap 和按轴自动尺寸。双端 Benchmark Release 模拟器验证真实 Skia 度量触发重排、JS 阻塞时拖拽预览、历史及 JSON 重载，并复验 P0 锚点。真机和完整 P1 验收待补。见 [容器流式布局](../../docs/profiles/flow-layout.md)。
- WP11.P0 让实时画布与导出共享分配前的 CPU 位图预算。B07 图像压力在双端 Release 模拟器验证了原图超额回退、零占位及回收，复验标准 B03 和导出取消、超时及编码成功。全链路压力、真机与长稳实验待验。见 [图像解码预算](../../docs/profiles/raster-pressure.md)。
- WP11.P0 接入带消费确认的场景交接。B07 双端 Release 模拟器各两轮验证暂停场景消费时 16 次独立事务与 8 个回执完整保留，恢复后提交最新快照。Android 第二轮提交用时 1,034 ms。真实呈现、GPU 拥塞与真机长稳仍待验。见 [场景交接与录制压力](../../docs/profiles/projection-pressure.md)。
- WP11.P0 增加精确基线的稀疏场景交接和完整快照恢复。B07 双端 Release 模拟器复测四轮，最终交接各传输 191 个节点，保留全部回执，恢复提交为 164–172 ms。两端完成拖拽与完整重载，视口逐像素一致。正式真机门槛待验。见 [稀疏场景交接复测](../../docs/profiles/projection-pressure.md#稀疏场景交接复测)。
- WP14.P1 接入可保存的元素变换时间线，支持 Tween、Spring、Keyframe、Path、Sequence、Parallel 和 Seek。双端 Release 模拟器验证连线随动、暂停和取消、手势接管、JS 阻塞播放与一次提交，复验 P0 过渡。真机和正式帧预算待验。见 [元素变换时间线](../../docs/profiles/transform-timeline.md)。
- WP4/8.P1 接入 Star、Pen、Arrow。双端 Release 模拟器验证形状编辑、Pen 的有界预览和一次事务，以及命中、移动、历史与 JSON；真机和正式帧预算待验。见 [Star、Pen 和 Arrow](../../docs/profiles/vector-elements.md)。
- WP4/11.P1 接入线性／径向渐变、内外描边、矢量遮罩、投影、模糊、颜色滤镜与单图元混合。双端 Release 模拟器验证视口与 PNG 像素、描边命中、历史及重载。位图遮罩、跨元素隔离和真机预算待验。见 [矢量绘制样式](../../docs/profiles/advanced-paint.md)。
- WP4/6/8.P1 接入容器轮廓裁剪和可持久化折叠。双端 Release 模拟器验证固定裁剪下的子节点拖拽、PNG 透明孔洞、连线显隐及历史重载。184 项自动测试通过，真机和正式帧预算待验。见 [容器轮廓裁剪与折叠](../../docs/profiles/container-clips.md)。
- WP10/14.P1 接入小地图、两轴滚动条、Graphite 同帧标尺与多段相机巡游。双端 Release 模拟器验证单轴导航、暂停与跳转、触摸接管、JS 阻塞期间的运动，文档保持 Revision 1。188 项自动测试通过，真机、辅助功能和正式性能预算待验。见 [相机导航控件与巡游](../../docs/profiles/camera-widgets.md)。
- WP8/12.P1 接入六向对齐、两轴等距分布和有限参考线。双端 Release 模拟器验证框选后的坐标、拖拽等距和对齐、历史重载、JS 阻塞预览及松手后的参考线清除。192 项自动测试通过，真机与 B04 正式负载待验。见 [对齐、等距分布与智能参考线](../../docs/profiles/smart-guides.md)。
- WP15.P1 接入文档自动保存、增量日志和检查点。双端 Release 模拟器验证实际文件、截断临时文件后的冷启动恢复、资产及历史产生的增量、检查点合并。199 项自动测试通过，剪贴板、资源包和真机验收待补。见 [文档自动保存与增量存储](../../docs/profiles/document-autosave.md)。
- WP15.P1 接入系统剪贴板与带内嵌资源的版本化文档包。双端 Release 模拟器验证跨文档粘贴、重复粘贴复用资源、撤销重做和冷启动重建图片，复原视口逐像素一致。204 项自动测试通过，SVG、WebP、真机和正式资源验收待补。见 [系统剪贴板与离线资源包](../../docs/profiles/canvas-package.md)。
- WP15.P1 交付可编辑 SVG 导入导出和公共 Skia 位图导出适配器。双端 Release 模拟器验证 SVG 往返及重做逐像素一致，移动图元及撤销、无损 WebP 与 PNG 逐像素一致、有损 WebP 保留 Alpha。209 项自动测试通过，真机与正式资源门槛待验。见 [SVG 与 WebP](../../docs/profiles/svg-webp.md)。
- WP11.P0 接入场景增量 512 KiB 估算字节预算、10 秒过期恢复和交接等待计量。B07 双端 Release 模拟器验证普通交接和过期增量一次恢复到最新全量，全部回执消费，解除暂停到 Graphite 提交为 807–850 ms，撤销、重做与重载通过。213 项自动测试通过。设备实际呈现、全量及其余队列预算和资源账本待验。见 [增量字节与过期恢复](../../docs/profiles/projection-pressure.md#增量字节与过期恢复)。
- WP11.P0 将编码数据暂存与 CPU 位图分开计量，画布和导出共用暂存额度。B07 双端 Release 模拟器在 96 KiB 暂存额度下实际排队，峰值均为 97,375 B，恢复后归零，原图切换无占位。复验冻结导出、超时、取消及离线资源包。215 项自动测试通过。真实 HTTPS、GPU 资源与真机长稳待验。见 [编码暂存复测](../../docs/profiles/raster-pressure.md#编码数据暂存复测)。
- WP11.P0 给场景交接加入按序号查询、单次补发和超时保留。B07 双端 Release 模拟器丢弃 Revision 34 的应用确认，查询恢复后消费全部 8 个回执并推进到 Revision 49，解除暂停至 Graphite 提交为 872–898 ms。复验普通增量、过期恢复、拖动、历史和重载。218 项自动测试通过，真机挂载恢复和资源门槛待验。见 [应用确认与补发](../../docs/profiles/projection-pressure.md#应用确认与补发)。
- WP8.P1 交付内置矢量路径的锚点与 Bézier 控制点。双端 Release 模拟器验证旋转和裁剪下的虚线预览，JS 阻塞期间的预览与最终提交为 0 像素差。安卓系统取消保持初始文档和视口，双端撤销、重做和 JSON 重载通过。220 项自动测试通过，扩展控制点与真机帧预算待验。见 [路径控制点](../../docs/profiles/path-control-editing.md)。
- WP8.P1 接入双轴倾斜手柄和单次变换事务。双端 Release 模拟器验证对边固定、祖先裁剪、JS 阻塞预览、历史及 JSON 重载。Android 系统取消复原初始文档和画面。223 项自动测试通过。组内隔离、图像裁剪、扩展控制点和真机预算待验。见 [倾斜变换](../../docs/profiles/selection-transform.md#wp8-p1-倾斜变换)。
- WP8.P1 接入嵌套组内编辑。双端 Release 模拟器验证组内命中和框选、组外遮挡、裁剪、辅助功能范围、JS 阻塞预览、跨组连线及历史重载。227 项自动测试通过。图像裁剪、扩展控制点和真机预算待验。见 [组内编辑](../../docs/profiles/group-editing.md)。
- WP8.P1 接入图像和图片填充的裁剪手柄。双端 Release 模拟器验证归一化源图坐标、逆仿射拖动、JS 阻塞预览、逐笔撤销重做、JSON 重载和 PNG 导出。Android 另验证系统取消。230 项自动测试通过。扩展控制点和真机预算待验。见 [图像裁剪](../../docs/profiles/image-crop.md)。
- WP8.P1 接入第三方单形状 Draw 手柄及作者属性绑定。双端 Release 模拟器验证轴向、吸附、JS 阻塞预览、单次历史、卸载及 JSON 重载后重新注册。Android 验证系统取消。工作区外归档验证公共 Core 入口，233 项自动测试通过。真机与正式性能验收待补。见 [自定义控制点](../../docs/profiles/custom-control-points.md)。
- WP9.P1 接入自定义连线路径手柄。独立双端 Release 模拟器验证折线手柄拖动、JS 阻塞预览、切换端点重接、历史、JSON 重载和路由重新注册。Android 额外验证系统取消。237 项自动测试通过，覆盖折线、二次和三次路径。完整工具栏、跨组高级路由及真机预算待验。见 [拖动路径控制点](../../docs/profiles/connector-route-extensions.md#拖动路径控制点)。
- WP9/10.P1 接入公开的节点与边工具栏。独立双端 Release 模拟器验证 JS 阻塞拖动、有效路径定位、视口隐藏、固定按钮尺寸及选择命令。239 项自动测试通过。动态连线组合、跨组高级路由与真机预算待验。见 [节点与边工具栏](../../docs/profiles/canvas-widgets.md#p1-节点与边工具栏)。
- WP9.P1 接入输出端口拖到输入端口的新建连线。独立双端 Release 模拟器验证 JS 阻塞时的候选与吸附、一次提交、边缘平移、满容量拒绝、选中边重接、撤销重做和 JSON 重载。Android 额外验证系统取消。244 项自动测试通过，含可靠回执、业务约束、失效代际及 Worklet 发布编译回归。跨组高级路由、真机和正式压力预算待验。见 [从端口拖动新建连线](../../docs/profiles/connector-route-extensions.md#从端口拖动新建连线)。
- WP9.P1 接入跨组边界路由。独立双端 Release 模拟器验证跨组容器拖动、候选重接、JS 阻塞预览、历史和 JSON 重载。拖动预览和提交画面逐像素一致，Android 系统取消保持原画面和版本。248 项自动测试通过，含嵌套、旋转、镜像、自由端点、仿射预览和命中。真机及 B09／REV 正式压力门槛待补。见 [跨组边界路由](../../docs/profiles/connector-route-extensions.md#跨组边界路由)。
- WP13.P1 接入可持久化的富文本区间、双向段落及 EditSession 样式保留。独立双端 Release 模拟器验证中英与阿拉伯文、emoji、原生编辑一次提交、历史和 JSON 重载。未编辑行逐像素保持，取消恢复初始画面。252 项自动测试通过，含组合输入、码点边界及外部格式冲突。画布自绘选区待实现，字体矩阵、B11 及真机输入法待验。见 [P1 富文本与双向段落](../../docs/profiles/text-paragraphs.md#p1-富文本与双向段落)。
- WP13.P1 接入基于 Skia 段落几何的画布自绘文本选区。独立双端 Release 模拟器验证 JS 阻塞拖选、完整 emoji、手柄调整、原生输入范围替换、撤销和重载，Android 另验系统取消。256 项自动测试通过。字体矩阵、B11 与真机输入法待验。见 [画布文本选区](../../docs/profiles/text-paragraphs.md#画布文本选区)。
- WP13.P1 增加 B11 P1 固定富文本负载与五套固定字体。双端 Release 模拟器验证 18 个文本框、513 个字形、无缺字或末行裁剪、两宿主初始画面 0 像素差、重复录制、双指缩放和 25 s 回放。P0 固定负载完整视口同步回归。B11 真机呈现、输入反馈和字形栅格化成本仍待采集。见 [B11 P1](../../docs/profiles/b11.md#p1-富文本与复杂脚本固定负载)。
- WP13.P1 新增可保存的视频图元和可选 Expo Video 屏幕播放适配器。双端 Release 模拟器验证 H.264 首帧、暂停 Seek、后台暂停、换源和删除关闭、撤销及重载恢复封面、缺失文件错误。Core 测试覆盖复制保留视频与封面、静态导出使用封面和播放目标失效。259 项自动测试通过。正式真机测量和实时纹理验收待补。见 [P1 视频图元](../../docs/profiles/video-elements.md)。
- WP13.P1 新增音频图元、随资产保存的峰值和独立的 Expo Audio 播放入口。双端 Release 模拟器验证单声道与立体声播放、暂停跳转、后台暂停、换源、播完重播、撤销重载和缺失音源，同时通过视频生命周期回归。265 项自动测试覆盖 WAV 样本重算、波形投影、静态导出、离线包和 Android 错误状态保留。真机测量待补。见 [P1 音频图元](../../docs/profiles/audio-elements.md)。
- WP13.P1 加入同一 Graphite 画布合成的 GIF 和动态 WebP。双端 Release 模拟器验证逐帧播放、末帧、透明度、祖先裁剪、前景遮挡、暂停、后台、换源、同源共享帧及重载，原有音频波形画面逐像素一致。273 项自动测试和独立消费应用类型检查通过。真机首帧和长稳性能待验。见 [GIF 与动态 WebP](../../docs/profiles/animated-images.md)。
- WP12/16.P1 交付公开 Layout 插件接口。双端 Release 模拟器验证示例插件、度量重排、卸载回退、JSON 重载、应用布局、撤销、拖动及内置布局回归。工作区外的归档消费应用验证注册、回退和恢复，277 项自动测试通过。Effect、Importer、Exporter 插件和真机验收待补。见 [布局插件](../../docs/profiles/layout-plugins.md)。
- WP15/16.P1 交付公开 Importer 和 Exporter 接口。双端 Release 模拟器验证第三方 SVG 往返、一次事务、撤销重做以及原有 PNG、JPEG 和无损 WebP 导出。模拟器内置和插件 SVG 逐字节一致，导入前后 PNG 逐像素一致。287 项自动测试通过，独立归档消费应用验证卸载后运行冻结快照。Effect 和真机验收待补。见 [导入与导出插件](../../docs/profiles/io-plugins.md)。
- WP4/16.P1 交付公开 Effect 插件接口。双端 Release 模拟器验证自定义颜色矩阵、遮罩透明孔洞、投影外扩、撤销重做、卸载回退、保存重载和视口与 PNG。原有样式基线逐像素一致。291 项自动测试及独立归档消费应用验证通过。四类扩展均已有候选实现和模拟器证据，真机及完整发布门槛待验。见 [Effect 插件](../../docs/profiles/effect-plugins.md)。
- WP3/4/16.P1 交付局部 SkSL 公开安装和 uniform ABI。双端 Release 模拟器验证无效源码和 ABI 拒绝、视口与 PNG、参数历史、卸载重载及路径控制点预览。JS 阻塞期间 iOS 7 次、Android 14 次提交，预览与最终提交像素差为 0。294 项自动测试及独立归档消费检查通过。真机冷态和 GPU 预算待测。见 [自定义 Shader](../../docs/profiles/custom-shaders.md)。
- WP3/4/10/11.P1 增加 Draw 和 Composite 自定义矢量 LOD 及 `auto`、`none`、`picture` 策略。双端 Release 模拟器验证两档简化、阈值滞回、远景命中与全细节 PNG。移动时缓存卡片复用三档 Picture，改色或重载重新录制。303 项自动测试及独立归档消费检查通过。Raster 策略与真机帧及回收预算待验收。见 [自定义 LOD 与 Picture 缓存](../../docs/profiles/custom-lod.md)。
- WP3/10/16.P1 交付外部定义声明的屏幕 Inspector，使用同一扩展命令、场景发布和撤销历史。双端 Release 模拟器验证五类属性一次提交、范围校验、锁定只读、取消及后台草稿处理、重载和缩放独立尺寸。307 项自动测试通过，独立归档消费者完成类型检查和双端 Hermes bundle。真机输入及无障碍准入待验收。见 [自定义 Inspector](../../docs/profiles/custom-inspector.md)。
- WP4/10/11.P1 接入可显式开启的 Raster 缓存，位图生成在独立工作线程执行。双端 Release 模拟器验证夹层遮挡下的对照绘制、平移复用、仅重栅格化改色图元、分数像素与低预算回退、重载及重挂。低预算回退与双端预热 Picture 逐像素一致。313 项自动测试及独立归档消费通过。真机 GPU 收益、资源峰值及回收预算待验收。见 [Raster 缓存](../../docs/profiles/custom-raster.md)。
- WP3/4/14/16.P1 交付可保存的自定义外观关键帧，与现有变换时间线共享播放和事务。双端 Release 模拟器验证 Seek、取消、连线随动、手势接管、终点 Undo/Redo 和重载。JS 阻塞期间 iOS 86 次、Android 111 次预览提交，恢复后各写入一次。317 项自动测试与独立 SDK 双端 Hermes bundle 通过。真机与正式帧及资源预算待验。见 [外观时间线](../../docs/profiles/appearance-timeline.md)。
- WP1/M1 的 iPhone 恢复连接，并安装当前工作树的签名 Release Benchmark。前台探针等待设备解锁，Android 仍缺真机。见 [iPhone 原位文本退出](../../docs/wp/WP01/P0/measurement-coverage.md#iphone-原位文本退出)。
- WP4/11/16.P1 接入视口图像需求、缩略图预测预取及自适应质量。10,000 元素的图像资源场景在双端 Release 模拟器各命中一次预取。饱和时两张图片均从缩略图绘制，未出现占位，恢复原图后与同视口基线逐像素一致。Android B03 旧路径通过 100 张图回归，324 项自动测试与公开归档消费检查通过。B07 媒体和重效果组合、长时预算及真机仍待验。见 [自适应图像质量和预测预取](../../docs/profiles/adaptive-images.md)。
- WP4/11/13.P1 将 GIF 和动态 WebP 纳入压力档调度，加入八个重效果图层的 B07 组合场景。双端 Release 模拟器均记录到受限帧发布、饱和期一次作者提交、恢复原图及 JSON 重载。325 项自动测试通过。原生音视频、持续过载和真机长稳仍待验。见 [B07 动态图片与重效果组合](../../docs/profiles/adaptive-images.md#b07-动态图片与重效果组合)。
- WP1/M1 已通过 USB 识别 Android API 35 实体设备与 Adreno 725。Release APK 安装被设备端取消，前台采集等待设备解锁与确认。见 [真机测量覆盖](../../docs/wp/WP01/P0/measurement-coverage.md)。
- WP11/13.P1 加入同文档 H.264、PCM 播放与冻结 PNG 导出组合。双端 Release 模拟器在饱和期间均采到两条播放时钟继续推进，第二个导出返回 `EXPORT_BUSY`，首个继续完成。取消、重试、画质恢复及重载关闭旧播放器通过。真机、持续过载和全资源账本仍待验。见 [B07 原生媒体与冻结导出](../../docs/profiles/adaptive-images.md#b07-原生媒体与冻结导出)。
- M4 建立四份独立扩展提案，登记其余 P2 能力。B08 基线用公开 Core SDK 复现 10,000 元素可接受、10,001 元素触发元素额度、100,000 元素触发序列化字符额度。两次拒绝均保留现有场景。流式候选与真机准入仍待完成。见 [P2 准入索引](../../docs/releases/p2.md)。
- WP06/07/08/16.P1 接入鼠标主键、鼠标和触控笔悬停及 Pen 压感。Android Release 模拟器原生事件验证悬停、拖拽、取消、撤销重载，以及 8 秒 JS 阻塞期间 31 次压感预览提交、恢复后一次作者提交。iOS Release 模拟器通过普通触摸与历史回归。327 项自动测试及归档消费通过。实物指针待验。见 [P1 指针输入](../../docs/profiles/pointer-input.md)。
- WP06/07/16.P1 在元素浏览器接入原生键盘导航及关联跳转。Android Release 模拟器验证原生按键、编辑交接、单次提交和焦点恢复，并在启用 TalkBack 时通过原生无障碍动作来回跳转。iOS Release 模拟器验证接收器焦点、无障碍动作发现、触摸编辑取消和焦点恢复。新增 Core API 通过独立归档消费，双端 Hermes 打包和 328 项自动测试通过。iOS 原始按键、外接键盘及真机读屏交互待验。见 [P1 键盘与关联元素](../../docs/profiles/canvas-semantics.md#p1-键盘与关联元素)。
- WP01.P0 在 iPhone 18 Pro 的最新签名 Release 复验初始场景和编辑退出，初始 `2:1` 与提交后 `2:2` 分别在获取 drawable 后 24.83 ms 和 24.91 ms 实际呈现，覆盖层在对应呈现之后移除。Android 真机在解锁后的安装重试仍受设备端限制。双端对照、真实 IME 和输入至呈现覆盖待补齐。[iPhone Release 样本](../../docs/wp/WP01/P0/evidence/ios-device-current-release-presentation.json)
- WP01.P0 已用 ADB 安装并启动 Android API 35 真机 Release。M1 的真实软键盘提交、场景 `2:1`／`2:2`／`3:1` 窗口读回及重载通过。修复 Benchmark 入口挤出画布后，双宿主 B01 各完成一次窗口 FrameTimeline 回放，初始 992 × 868 画布 0 像素差。四阶段注入重挂后同样 0 像素差。iPhone 双宿主 B01 各完成五次实际呈现采集，合并 P95 均为 8.341 ms。仍需补齐 Android 重复、有效内容关联、触摸反馈、冷态和资源预算。[M0 验收记录](../../docs/wp/WP01/P0/acceptance.md) · [B01 真机样本](../../docs/profiles/b01.md#android-真机窗口对照)
- WP00.P0 归档 5 个固定上游提交的 56 个源文件、许可和 Skia 安装补丁比对，登记已有设备、基准负载与各通道资源限额。B02／B06 通过公开 SDK 及真实 Benchmark 入口复验两种固定规模，双端 Release 模拟器四轮均完成 25 秒平移和缩放，回放终点与起点画布逐像素一致。330 项自动测试通过。B05/B10、设备有效呈现、输入、质量资源和分发通知仍待签收。[WP00](../../docs/wp/WP00/P0/acceptance.md) · [B02/B06](../../docs/profiles/vector-load.md)
- WP01/07.P0 交付 B05 的 1,000 元素、20 可见混合卡片和 15 条连接。双端 Release 模拟器复验实际触摸、竞争点按保留唯一原位输入框、取消、原生键盘单次提交、匹配窗口后卸载及保存重载。像素栅格对齐后最大布局偏差为 Android 0.181 dp、iOS 0.150 dp。331 项自动测试通过。iPhone 已装签名包，锁屏阻止真机启动；B05 逐帧覆盖和 B10 冷态仍待验。[B05](../../docs/profiles/b05.md)
- WP01/11.P0 交付 B10 的交互式 B01 场景、原生启动时钟及正常画面和点选窗口读回。Android Release 模拟器完成新装、清缓存、升级各 5 次，加载至正常画面最大 756.687 ms，加载至点选反馈最大 899.379 ms。Android 真机通过 ADB 保留数据升级至构建号 2，正常画面用时 478.849 ms，人工点按后读回选中态。iOS Release 模拟器新装验证正常画面和点选，首次窗口确认用时 1,024.370 ms。真机冷态矩阵、首次效果与呈现分布待验。[B10](../../docs/profiles/b10.md)


## 架构收敛与生产强化

- 按规格 §10 将 Background、Content 与 Interaction 帧失效及队列准入集中到公开 SDK 使用的 Graphite 调度路径。已接入 CanvasView、设备代次和应用侧资源观察，并完成源码拆分及 1000 行 CI 门槛。
- iPhone B02 五轮 drawable P95 均为 25.004 ms。B06 队列深度 1 与 2 的 P95 接近。Android B07 普通和丢确认恢复降低至约 390 ms，刻意走全量恢复仍为 2.423 s。
- Android 混合长稳约 12 分钟后无法继续正常推进。显式退役场景、缓存和交接队列后，独立 B02/B03 的反复挂载仍复现 Native Heap 增长。B05 连续逐帧与 B10 真机完整重置矩阵也未满足。M0、M1、M2 保持 BLOCKED。[实现、检查和原始证据](../../docs/releases/architecture-hardening.md)
- P0 的 15 个 FUNC 分组与 P1 的 18 个发布条目已根据 Leafer 和 xyflow 官方行为逐项核对，所有新增范围继续冻结。[功能审计](../../docs/releases/leafer-xyflow-audit.md)
- H1–H2 历史真机基线 `a2530e4`（基于 `970620b`）的 Android B02 四次退出静置后净增约 29 MiB，B07 独立全量提交为 772／830 ms，Android 30 分钟混合长稳最终 PSS 净增 123,672 KiB（H1-02 历史为 `FAIL`），iOS 真机与实际呈现保持 `BLOCKED`。[H1](../../docs/wp/WP11/P0/h1-acceptance.md) · [H2](../../docs/wp/WP11/P0/h2-transfer-profile.md)
- **Stage 1–4 架构收敛与双端 Release 模拟器全绿（2026-12-04）**：完成全部 P0/P1 代码缺口、H3 公共 SDK 收敛（`CanvasProvider` + 9 Hooks + `<CanvasView engine={engine}>` + `<Background />` + 公开原位 `TextInput` Host + `CanvasSemantics` + `defineElement`/`engine.use`/`ElementHandle` + 10 桶 `CanvasResourceLedger` 与泄漏修复 + `DefaultGpuUnavailableView` + Floating Origin ±1M + 显式 4 态 `QualityState` + P1 位图遮罩/组隔离/`CanvasFontRegistry`/iOS 指针与动画打断）、`docs/adr/ADR-01..08.md` 与 `docs/feature-parity-matrix.md`。外部 Consumer 删减 982 净行重复胶水（0 私有导入），iOS/Android `.tgz` Expo Hermes 打包均通过。全工作区 `pnpm test`（**93/93 文件、426/426 用例**）、4/4 Python 测试、**340-worklet Babel 作用域审计（0 未绑定全局）**、`pnpm lint`（含 1000 行门禁）与 `pnpm typecheck` 全绿；iOS 27.0 与 Android API 36 Release 模拟器通过双端四阶段录制恢复、20 轮总账探针（`live=0/bytes=0/disposed=80/leaked=0`）、`DefaultGpuUnavailableView`、P1 遮罩/隔离/PNG `568×440`、±1M Floating Origin 与收敛后 M1/B05 验证。按 §2.2 / ARC-22 诚实口径，所有物理真机专属门槛延后，M0、M1、M2、M3 总体 Gate 保持 `BLOCKED`（0 `PASS`）。[ADR-07](../../docs/adr/ADR-07.md) · [功能矩阵](../../docs/feature-parity-matrix.md) · [架构强化](../../docs/releases/architecture-hardening.md)
