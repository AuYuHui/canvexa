# Canvexa 与 Leafer、xyflow 功能对标

2026-12-04（同步 Stage 1–4 架构收敛与双端 Release 模拟器闭环基线）。范围为 Canvexa 规格 v1.1 的 P0 FUNC-01–15 和全部 18 项 P1 发布条目。上游行为以官方文档为准，源码比较沿用仓库固定提交；React Flow 示例代表应用侧用法。按 §2.2 / ARC-22 状态诚实口径，代码与双端模拟器已闭环项在完成物理真机与 WP17 签收前不提前标为 `PASS`。[功能矩阵](../feature-parity-matrix.md) · [固定源码版本](../provenance.md) · [P0 发布清单](p0.md) · [P1 发布清单](p1.md)

## P0

| 功能 | Leafer | xyflow / React Flow | Canvexa 实现与差距 |
|---|---|---|---|
| FUNC-01 图元与样式 | 图形、填充、描边和层序。[UI 属性][leafer-ui] | 自定义节点、边和端口。[核心概念][xy-concepts] | 标准图元、路径、paint、文本段落与图像回退均已接入公开 SDK 并通过双端 Release 模拟器验证。真机色彩与性能预算待验。[标准图元](../profiles/standard-shapes.md) · [样式](../profiles/paint-styles.md) |
| FUNC-02 分组、裁剪 | 父子世界矩阵、遮罩及继承透明度。[UI 属性][leafer-ui] | Sub Flows 提供父子关系和坐标约束。[Sub Flows][xy-subflows] | 支持嵌套仿射、层序、矩形/轮廓裁剪与容器 `saveLayer` 组隔离，已覆盖画面、命中与 PNG 导出。真机性能预算与 P2 任意原生穿插合成（`P2-COMPOSITION-01`）按各自门槛验收。[容器](../profiles/containers.md) · [编组](../profiles/grouping.md) |
| FUNC-03 自定义图元与宿主 | 自定义插件和 HTML 内容扩展。[插件目录][leafer-plugins] | 自定义节点渲染 React 内容并注册 Handle。[核心概念][xy-concepts] | 已补齐 `defineElement`、`PreparedCostEnvelope`、`engine.use`、Draw/Composite JSX、Native `screen` 与受限原位宿主及定义安装，双端模拟器与 `packages/example-card`（40/40）通过。原位跨通道逐帧交接待真机 B05 验证（`BLOCKED`）。[Composite JSX](../profiles/composite-jsx.md) · [定义安装](../profiles/definition-installation.md) |
| FUNC-04 相机与坐标 | zoom、fit、聚焦元素及区域。[插件目录][leafer-plugins] | 视口操作、平移缩放事件。[实例][xy-instance] | 焦点缩放、惯性、fit、Camera-relative Floating Origin（`±1,000,000` @ `32×`/`1/64×`）与公开 `<Background variant="dots\|lines\|none" />` L1 无限网格已通过双端模拟器验证。真机极值呈现与冷态待验。[相机](../profiles/camera-controls.md) |
| FUNC-05 输入与命中 | 指针事件、拖拽及填充与描边命中配置。[事件][leafer-events] | 拖动、框选、连接与重接事件。[API][xy-api] | Worklet 统一触摸会话已补齐 iOS 第二指 `drag→pinch` 接管、指针归一化与定制命中，并通过 340-worklet 零未绑定全局审计及双端模拟器验证。真机硬件触摸延迟与呈现对账待验。[触摸](../profiles/canvas-touch.md) · [命中](../profiles/runtime-hit.md) |
| FUNC-06 原生输入 | Editor 和内部文字编辑。[Text][leafer-text] | 自定义节点可包含输入控件。[核心概念][xy-concepts] | 公开 SDK 已落地受限静态相机原位 `TextInput` Host（≤1、`DEFERRED_COMPOSITION`、超时、`EditSession` 草稿恢复）与显式 `screen` 降级，双端模拟器 M1/B05 与 Screen 控件均已闭环。物理真机逐帧连续性、CJK/Arabic IME 与第二指待验（`BLOCKED`）。[原生控件](../profiles/native-screen-controls.md) · [B05](../profiles/b05.md) |
| FUNC-07 编辑与历史 | 多选、框选、编组与变换。[Editor][leafer-editor] | 选择、删除、拖移、resize 和上下文菜单示例。[API][xy-api] · [示例][xy-menu] | 多目标仿射链、选择、锁定、`ElementHandle`、工具注册与原子历史事务已收敛至公开 `<CanvasView engine={engine}>`，双端模拟器通过编辑、B04 与 B09 验证。真机交互顺序与正式性能待验。[变换](../profiles/selection-transform.md) · [工具](../profiles/tool-command-route.md) |
| FUNC-08 连接与端口 | 官方箭头和社区连线扩展。[插件目录][leafer-plugins] | Handle ID、连接约束、预览、路由与重接。[Handle][xy-handle] · [API][xy-api] | 索引、四种路由、重接、历史及公开 `useElementConnections`/`useConnectionState` Hooks 已通过双端模拟器验证。复杂跨组与动态端口真机压力走 B09。[M1](../profiles/m1.md) · [连接扩展](../profiles/connector-route-extensions.md) |
| FUNC-09 控件与 Portal | 视口、滚动条和编辑控件。[插件目录][leafer-plugins] | Controls、MiniMap、Panel、工具栏及视口 Portal。[API][xy-api] | 已补齐 `CanvasProvider`、全部 9 个 §13.1 Hooks 及 Context 联动 `Controls`/`Toolbar`/`Portal`/`SelectionToolbar`，外部 Consumer 双端打包与模拟器验证通过。真机跨通道同步待取证。[画布控件](../profiles/canvas-widgets.md) |
| FUNC-10 布局与吸附 | Flow 支持换行、间距、对齐和自动尺寸。[Flow][leafer-flow] | 节点坐标和网格吸附由公开接口控制。[API][xy-api] | 基础布局、锚点约束与联动 `<Background />` 间距的网格/边缘吸附已通过双端模拟器与迟到度量单测及 B04 100 项吸附验证。真机字体/资源度量与正式大组负载待验。[布局](../profiles/layout.md) · [吸附](../profiles/smart-guides.md) |
| FUNC-11 文字与图像 | 独立 Text、字体与图像绘制能力。[概览][leafer-guide] · [Text][leafer-text] | 文本和图像可由节点内容提供。[核心概念][xy-concepts] | 段落、公开 `CanvasFontRegistry`、图像异步解码/LOD 滞回与退休零泄漏释放（双端 20 轮 `CanvasResourceLedger` 探针 `live=0/leaked=0`）已闭环。真机 B03/B10/B11、HTTPS 与物理内存待验。[段落](../profiles/text-paragraphs.md) · [图像](../profiles/image-assets.md) |
| FUNC-12 动画 | Animation 提供关键帧、路径、循环和 seek。[插件目录][leafer-plugins] | 视口实例和自定义节点承载动画。[实例][xy-instance] | 相机过渡与作者变换共享有效姿态和终点事务，已补齐中途打断（`interruptTransformSlot`, `autoResume: false`）与显式恢复策略（`resumeTransformTimeline`），双端模拟器与单测通过。真机接管与帧预算待验。[变换时间线](../profiles/transform-timeline.md) |
| FUNC-13 文档与导出 | JSON、区域和位图导出。[导出][leafer-export] | 官方示例保存节点、边与视口并恢复。[Save and Restore][xy-save] | 已落地文档迁移、未知类型无损占位、冻结快照、可取消导出、Native `exportPolicy`（`skia-fallback`/`export-renderer`/`UNSUPPORTED_EXPORT_ELEMENT`）与 History/Export 共享 `AssetPinLedger`，双端模拟器通过 PNG `568×440` 导出。真机内存峰值待验。[导出](../profiles/export.md) |
| FUNC-14 公共 SDK | 插件和自定义编辑工具。[插件目录][leafer-plugins] | 组件、Hooks、实例与节点/边扩展。[API][xy-api] | 已完成 H3 公共 SDK 收敛（`defineElement`、`engine.use`、`nodeTypes`/`edgeTypes`、`CanvasProvider` + 9 Hooks、全功能 `<CanvasView engine={engine}>`）；独立 Consumer 精简 −982 行胶水、0 私有导入，双端 `.tgz` Expo 打包与模拟器均通过。真机与 WP17 签收待验。[独立应用](../profiles/release-consumer.md) |
| FUNC-15 无障碍 | 文档记录焦点与交互状态。[事件][leafer-events] · [插件目录][leafer-plugins] | 默认键盘导航、节点与边焦点，以及屏幕阅读器提示。[Accessibility][xy-a11y] | 公开 `CanvasSemantics`、唯一语义 Owner 交接与焦点恢复已收敛进 `@canvexa/react-native`，双端模拟器通过收敛后 M1 语义抽屉与 TalkBack 回归。真机实物键盘、VoiceOver/TalkBack 与原位交接待验。[语义](../profiles/canvas-semantics.md) |

## P1

| 发布条目 | 上游参照 | Canvexa 候选与差距 |
|---|---|---|
| P1-ELEMENT-01 | Leafer 图元与箭头，React Flow 节点和边。[插件目录][leafer-plugins] · [核心概念][xy-concepts] | Star、Pen（含 JS stall 预览与压感）、Arrow 已在双端 Release 模拟器闭环。真机压感及帧预算待验。[图元](../profiles/vector-elements.md) |
| P1-PAINT-01 | Leafer 多层填充、描边、阴影、mask、erase 与 blend。[样式][leafer-style] | 渐变、对齐描边、阴影、矢量与 alpha/luminance 位图遮罩、12 种 Skia 混合模式及容器 `saveLayer` 组隔离均已落地，单测与双端 Release 模拟器 `p1-paint-isolation` 视口及 PNG `568×440` 导出均通过。真机性能预算待验。[进阶样式](../profiles/advanced-paint.md) |
| P1-SCENE-01 | Leafer 层级与 mask，React Flow Sub Flows。[UI 属性][leafer-ui] · [Sub Flows][xy-subflows] | 嵌套轮廓裁剪与可持久化折叠已通过双端模拟器验证（含拖拽、视口/PNG 与连线显隐）。真机设备成本与帧预算待验。[容器裁剪](../profiles/container-clips.md) |
| P1-LAYOUT-01 | Leafer Flow，React Flow 外部布局所需的节点和定位 API。[Flow][leafer-flow] · [API][xy-api] | Flex、Wrap、Grid、padding、gap 与自动尺寸已通过双端模拟器（含迟到度量与历史）。真机复验与发布验收待补。[流式布局](../profiles/flow-layout.md) |
| P1-CAMERA-01 | Leafer 滚动条、React Flow MiniMap 和 Controls。[插件目录][leafer-plugins] · [组件][xy-components] | Context 联动 `CanvasMiniMap`、`CanvasScrollbars`、同帧标尺与相机巡游已通过双端模拟器验证。真机帧预算与辅助功能待验。[相机控件](../profiles/camera-widgets.md) |
| P1-INPUT-01 | Leafer 指针事件和状态，React Flow 键盘及读屏。[事件][leafer-events] · [Accessibility][xy-a11y] | 统一鼠标/悬停/Apple Pencil 压感倾角归一化、iOS/Android 硬件键映射与公开语义桥已通过双端模拟器与单测。实物外设、外接键盘与真机读屏待验。[指针](../profiles/pointer-input.md) · [语义](../profiles/canvas-semantics.md) |
| P1-EDITOR-01 | Leafer 编辑工具、剪裁与变换钩子，React Flow 节点 resize 控件。[Editor][leafer-editor] · [API][xy-api] | 倾斜、嵌套组内编辑、图像裁剪、路径与自定义控制点均已通过双端模拟器验证。真机与正式性能预算待验。[组内编辑](../profiles/group-editing.md) · [裁剪](../profiles/image-crop.md) · [控制点](../profiles/custom-control-points.md) |
| P1-SNAP-01 | Leafer 编辑钩子与 React Flow 网格吸附。[Editor][leafer-editor] · [API][xy-api] | 六向对齐、两轴等距分布和智能参考线已通过双端模拟器验证。真机与 B04 正式负载待验。[智能参考线](../profiles/smart-guides.md) |
| P1-CUSTOM-01 | Leafer 插件及动画，React Flow 自定义组件和覆盖层。[插件目录][leafer-plugins] · [API][xy-api] | SkSL、矢量 LOD、接入总账的 Picture/Raster 缓存、Context 联动 Inspector 与外观关键帧均已通过双端模拟器验证。真机资源峰值与合成预算待验。[Shader](../profiles/custom-shaders.md) · [Raster](../profiles/custom-raster.md) · [外观](../profiles/appearance-timeline.md) |
| P1-GRAPH-01 | React Flow 工具栏、动态 Handle、自定义边与重接；Leafer 有箭头与社区连线。[API][xy-api] · [插件目录][leafer-plugins] | Context 联动 Node/Edge Toolbar、跨组边界路由、路径控制点和拖端口新建已通过双端模拟器与独立 Consumer 验证。B09 真机压力待验。[连接扩展](../profiles/connector-route-extensions.md) |
| P1-TEXT-01 | Leafer Text 与内部编辑器，React Flow 自定义节点。[Text][leafer-text] · [核心概念][xy-concepts] | 公开 `CanvasFontRegistry`、富文本区间格式化命令（原子撤销）、双向/复杂脚本/emoji 与自绘选区已通过双端模拟器验证。B11 真机字体、缩放与 IME 待验。[B11](../profiles/b11.md) |
| P1-MEDIA-01 | Leafer HTML 扩展和 React Flow 自定义节点可承载应用内容。[插件目录][leafer-plugins] · [核心概念][xy-concepts] | 视频封面、静态导出与可选屏幕播放器（`@canvexa/react-native/video`，根入口 type-only）已接入 `CanvasResourceLedger`（`mediaBuffer` 桶）并通过双端模拟器。真机与实时纹理另行验收。[视频](../profiles/video-elements.md) |
| P1-MEDIA-02 | Leafer 帧动画扩展，React Flow 自定义内容。[插件目录][leafer-plugins] · [核心概念][xy-concepts] | 音频波形/受控播放（`@canvexa/react-native/audio`）及主画布 GIF/动态 WebP 均已接入 `CanvasResourceLedger`（`mediaBuffer`/`animatedAtlas` 桶）并修复帧退休泄漏，双端模拟器与零泄漏单测通过。真机首帧与长时驻留待验。[音频](../profiles/audio-elements.md) · [动图](../profiles/animated-images.md) |
| P1-ANIMATION-01 | Leafer 关键帧、路径、循环与 seek；React Flow 视口和自定义节点。[插件目录][leafer-plugins] · [实例][xy-instance] | Tween、Spring、Keyframe、Path、Sequence、Parallel、Seek 及中途打断/显式恢复策略均已通过双端模拟器与单测。真机帧预算待验。[时间线](../profiles/transform-timeline.md) |
| P1-DOCUMENT-01 | Leafer 图元序列化，React Flow 保存与恢复示例。[UI 属性][leafer-ui] · [Save and Restore][xy-save] | 自动保存、截断临时文件恢复、增量日志检查点、系统剪贴板与离线资源包已通过双端模拟器验证。真机与正式资源对账待补。[增量存储](../profiles/document-autosave.md) · [离线包](../profiles/canvas-package.md) |
| P1-IO-01 | Leafer 多种位图及 JSON，React Flow 结构状态导出。[导出][leafer-export] · [Save and Restore][xy-save] | 可编辑 SVG 往返、Skia WebP 编码与离线资源包已通过双端模拟器验证。真机与极限资源上限按发布清单验收。[SVG 与 WebP](../profiles/svg-webp.md) |
| P1-EXTENSION-01 | Leafer 插件生态，React Flow 组件、Hooks 与回调。[插件目录][leafer-plugins] · [API][xy-api] | Layout、Effect、Importer、Exporter 与 `CanvasPlugin`（`engine.use`）均已接入公开 Core SDK，并通过 `packages/example-card`（40/40）与双端模拟器验证。真机资源门槛与 WP17.P1 验收待补。[布局](../profiles/layout-plugins.md) · [效果](../profiles/effect-plugins.md) · [I/O](../profiles/io-plugins.md) |
| P1-PERFORMANCE-01 | Leafer 局部更新路径，React Flow 可见元素裁剪配置与大图指导。[源码审计](../wp/WP00/P0/acceptance.md) · [Performance][xy-perf] | 显式 4 态 `QualityState`（`NORMAL`/`PRESSURE`/`SATURATED`/`RECOVERING`）与滞回恢复、预测预取及工作线程栅格化已通过双端模拟器与单测。真机持续过载、GPU 驻留及物理内存预算待验。[自适应质量](../profiles/adaptive-images.md) |

[leafer-ui]: https://www.leaferjs.com/ui/en/reference/display/UI.html
[leafer-plugins]: https://www.leaferjs.com/ui/plugin/
[leafer-events]: https://www.leaferjs.com/ui/en/guide/basic/event.html
[leafer-editor]: https://www.leaferjs.com/ui/en/plugin/in/editor/
[leafer-text]: https://www.leaferjs.com/ui/en/reference/display/Text.html
[leafer-guide]: https://www.leaferjs.com/ui/en/guide/
[leafer-style]: https://www.leaferjs.com/ui/en/guide/basic/style.html
[leafer-flow]: https://www.leaferjs.com/ui/guide/plugin/flow.html
[leafer-export]: https://www.leaferjs.com/ui/en/reference/UI/export.html
[xy-concepts]: https://reactflow.dev/learn/concepts/terms-and-definitions
[xy-subflows]: https://reactflow.dev/learn/layouting/sub-flows
[xy-api]: https://reactflow.dev/api-reference/react-flow
[xy-instance]: https://reactflow.dev/api-reference/hooks/use-react-flow
[xy-components]: https://reactflow.dev/learn/concepts/built-in-components
[xy-handle]: https://reactflow.dev/api-reference/components/handle
[xy-menu]: https://reactflow.dev/examples/interaction/context-menu
[xy-save]: https://reactflow.dev/examples/interaction/save-and-restore
[xy-a11y]: https://reactflow.dev/learn/advanced-use/accessibility
[xy-perf]: https://reactflow.dev/learn/advanced-use/performance
