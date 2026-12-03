# Canvexa 与 Leafer、xyflow 功能对标

2026-12-03。范围为 Canvexa 规格 v1.1 的 P0 FUNC-01–15 和全部 P1 发布条目。上游行为以官方文档为准，源码比较沿用仓库固定提交。React Flow 示例代表应用侧用法；候选实现的发布状态以 Canvexa 的设备和支持矩阵为准。[固定源码版本](../provenance.md) · [P0 发布清单](p0.md) · [P1 发布清单](p1.md)

## P0

| 功能 | Leafer | xyflow / React Flow | Canvexa 实现与差距 |
|---|---|---|---|
| FUNC-01 图元与样式 | 图形、填充、描边和层序。[UI 属性][leafer-ui] | 自定义节点、边和端口。[核心概念][xy-concepts] | 标准图元、路径和 paint 已接入 SDK。设备色彩与性能仍按发布门槛验收。[标准图元](../profiles/standard-shapes.md) · [样式](../profiles/paint-styles.md) |
| FUNC-02 分组、裁剪 | 父子世界矩阵、遮罩及继承透明度。[UI 属性][leafer-ui] | Sub Flows 提供父子关系和坐标约束。[Sub Flows][xy-subflows] | 支持嵌套仿射、层序和裁剪，已覆盖画面与命中。复杂跨元素混合合成仍有独立门槛。[容器](../profiles/containers.md) · [编组](../profiles/grouping.md) |
| FUNC-03 自定义图元与宿主 | 自定义插件和 HTML 内容扩展。[插件目录][leafer-plugins] | 自定义节点渲染 React 内容并注册 Handle。[核心概念][xy-concepts] | Draw、Composite JSX、Native screen 与定义安装已有入口。原位能力单独按 B05 验证。[Composite JSX](../profiles/composite-jsx.md) · [定义安装](../profiles/definition-installation.md) |
| FUNC-04 相机与坐标 | zoom、fit、聚焦元素及区域。[插件目录][leafer-plugins] | 视口操作、平移缩放事件。[实例][xy-instance] | 焦点缩放、惯性与 fit 已接入，真机极值和有效呈现待验。[相机](../profiles/camera-controls.md) |
| FUNC-05 输入与命中 | 指针事件、拖拽及填充与描边命中配置。[事件][leafer-events] | 拖动、框选、连接与重接事件。[API][xy-api] | Worklet 管理触摸会话、第二指接管和定制命中。仍需输入序列与有效呈现对账。[触摸](../profiles/canvas-touch.md) · [命中](../profiles/runtime-hit.md) |
| FUNC-06 原生输入 | Editor 和内部文字编辑。[Text][leafer-text] | 自定义节点可包含输入控件。[核心概念][xy-concepts] | Screen 表单已有样本。B05 需验证 IME、覆盖连续性、焦点和物理输入目标。[原生控件](../profiles/native-screen-controls.md) · [B05](../profiles/b05.md) |
| FUNC-07 编辑与历史 | 多选、框选、编组与变换。[Editor][leafer-editor] | 选择、删除、拖移、resize 和上下文菜单示例。[API][xy-api] · [示例][xy-menu] | 仿射、选择、锁定、工具注册与历史事务已有候选，真机交互顺序待验。[变换](../profiles/selection-transform.md) · [工具](../profiles/tool-command-route.md) |
| FUNC-08 连接与端口 | 官方箭头和社区连线扩展。[插件目录][leafer-plugins] | Handle ID、连接约束、预览、路由与重接。[Handle][xy-handle] · [API][xy-api] | 索引、路由、重接与历史已有候选，复杂跨组和动态端口压力走 B09。[M1](../profiles/m1.md) · [连接扩展](../profiles/connector-route-extensions.md) |
| FUNC-09 控件与 Portal | 视口、滚动条和编辑控件。[插件目录][leafer-plugins] | Controls、MiniMap、Panel、工具栏及视口 Portal。[API][xy-api] | 公共控件和世界/屏幕 Portal 已接入。跨通道同步仍需真机取证。[画布控件](../profiles/canvas-widgets.md) |
| FUNC-10 布局与吸附 | Flow 支持换行、间距、对齐和自动尺寸。[Flow][leafer-flow] | 节点坐标和网格吸附由公开接口控制。[API][xy-api] | 基础布局、约束和吸附已实现，正式负载须覆盖度量迟到与大组拖放。[布局](../profiles/layout.md) · [吸附](../profiles/smart-guides.md) |
| FUNC-11 文字与图像 | 独立 Text、字体与图像绘制能力。[概览][leafer-guide] · [Text][leafer-text] | 文本和图像可由节点内容提供。[核心概念][xy-concepts] | 段落、固定字体、图像回退和资源版本已接入，B10/B11 真机仍需验收。[段落](../profiles/text-paragraphs.md) · [图像](../profiles/image-assets.md) |
| FUNC-12 动画 | Animation 提供关键帧、路径、循环和 seek。[插件目录][leafer-plugins] | 视口实例和自定义节点承载动画。[实例][xy-instance] | 相机过渡与作者变换共享有效姿态和终点事务，真机接管与帧预算待验。[变换时间线](../profiles/transform-timeline.md) |
| FUNC-13 文档与导出 | JSON、区域和位图导出。[导出][leafer-export] | 官方示例保存节点、边与视口并恢复。[Save and Restore][xy-save] | 有文档迁移、未知类型保留、冻结快照与可取消导出，pin 及资源峰值待对账。[导出](../profiles/export.md) |
| FUNC-14 公共 SDK | 插件和自定义编辑工具。[插件目录][leafer-plugins] | 组件、Hooks、实例与节点/边扩展。[API][xy-api] | 提供公开包、CanvasView、独立 Consumer。复杂编辑继续使用公开 Worklet 与原生输入模块。[独立应用](../profiles/release-consumer.md) |
| FUNC-15 无障碍 | 文档记录焦点与交互状态。[事件][leafer-events] · [插件目录][leafer-plugins] | 默认键盘导航、节点与边焦点，以及屏幕阅读器提示。[Accessibility][xy-a11y] | SDK 已有原生语义节点、操作和焦点协议，实物键盘、读屏及原位交接仍待验。[语义](../profiles/canvas-semantics.md) |

## P1

| 发布条目 | 上游参照 | Canvexa 候选与差距 |
|---|---|---|
| P1-ELEMENT-01 | Leafer 图元与箭头，React Flow 节点和边。[插件目录][leafer-plugins] · [核心概念][xy-concepts] | Star、Pen、Arrow 有双端样本，真机压感及帧预算待验。[图元](../profiles/vector-elements.md) |
| P1-PAINT-01 | Leafer 多层填充、描边、阴影、mask、erase 与 blend。[样式][leafer-style] | 渐变、描边、矢量遮罩及部分滤镜和混合已覆盖。位图遮罩、跨元素隔离及真机预算待验。[进阶样式](../profiles/advanced-paint.md) |
| P1-SCENE-01 | Leafer 层级与 mask，React Flow Sub Flows。[UI 属性][leafer-ui] · [Sub Flows][xy-subflows] | 可持久化折叠及嵌套轮廓已实现，待验设备成本和连接恢复。[容器裁剪](../profiles/container-clips.md) |
| P1-LAYOUT-01 | Leafer Flow，React Flow 外部布局所需的节点和定位 API。[Flow][leafer-flow] · [API][xy-api] | Flex、Wrap、Grid、padding 和自动尺寸已有双端样本，待真机复验度量及历史。[流式布局](../profiles/flow-layout.md) |
| P1-CAMERA-01 | Leafer 滚动条、React Flow MiniMap 和 Controls。[插件目录][leafer-plugins] · [组件][xy-components] | 小地图、双轴滚动条、标尺和巡游已有候选，待设备帧预算与辅助功能。[相机控件](../profiles/camera-widgets.md) |
| P1-INPUT-01 | Leafer 指针事件和状态，React Flow 键盘及读屏。[事件][leafer-events] · [Accessibility][xy-a11y] | 鼠标、悬停、笔压、键盘与读屏已有候选，实物测试矩阵待补。[指针](../profiles/pointer-input.md) · [语义](../profiles/canvas-semantics.md) |
| P1-EDITOR-01 | Leafer 编辑工具、剪裁与变换钩子，React Flow 节点 resize 控件。[Editor][leafer-editor] · [API][xy-api] | 倾斜、组内编辑、图像裁剪与路径控制点已有候选，正式真机预算待验。[组内编辑](../profiles/group-editing.md) · [裁剪](../profiles/image-crop.md) · [控制点](../profiles/custom-control-points.md) |
| P1-SNAP-01 | Leafer 编辑钩子与 React Flow 网格吸附。[Editor][leafer-editor] · [API][xy-api] | 六向对齐、两轴分布和智能参考线已有双端样本，待 B04 真机负载。[智能参考线](../profiles/smart-guides.md) |
| P1-CUSTOM-01 | Leafer 插件及动画，React Flow 自定义组件和覆盖层。[插件目录][leafer-plugins] · [API][xy-api] | SkSL、LOD、Inspector、Raster 和外观关键帧已有实现。资源峰值与合成预算待验。[Shader](../profiles/custom-shaders.md) · [Raster](../profiles/custom-raster.md) · [外观](../profiles/appearance-timeline.md) |
| P1-GRAPH-01 | React Flow 工具栏、动态 Handle、自定义边与重接；Leafer 有箭头与社区连线。[API][xy-api] · [插件目录][leafer-plugins] | 工具栏、跨组路由、路径控制点和拖端口创建已有独立 App 样本，B09 真机待验。[连接扩展](../profiles/connector-route-extensions.md) |
| P1-TEXT-01 | Leafer Text 与内部编辑器，React Flow 自定义节点。[Text][leafer-text] · [核心概念][xy-concepts] | 富文本、双向文字、复杂脚本和选区已实现，待 B11 真机字体、缩放和 IME。[B11](../profiles/b11.md) |
| P1-MEDIA-01 | Leafer HTML 扩展和 React Flow 自定义节点可承载应用内容。[插件目录][leafer-plugins] · [核心概念][xy-concepts] | 视频封面、屏幕播放器和 seek 有候选，实时纹理与真机另行验收。[视频](../profiles/video-elements.md) |
| P1-MEDIA-02 | Leafer 帧动画扩展，React Flow 自定义内容。[插件目录][leafer-plugins] · [核心概念][xy-concepts] | 音频波形、播放、GIF 和动态 WebP 已接入，真机音频连续性及长时驻留待验。[音频](../profiles/audio-elements.md) · [动图](../profiles/animated-images.md) |
| P1-ANIMATION-01 | Leafer 关键帧、路径、循环与 seek；React Flow 视口和自定义节点。[插件目录][leafer-plugins] · [实例][xy-instance] | Tween、Spring、路径和组合时间线共享姿态解析，真机预算待验。[时间线](../profiles/transform-timeline.md) |
| P1-DOCUMENT-01 | Leafer 图元序列化，React Flow 保存与恢复示例。[UI 属性][leafer-ui] · [Save and Restore][xy-save] | 日志、检查点和剪贴板资源包都有样本，待正式资源对账与真机恢复。[增量存储](../profiles/document-autosave.md) · [离线包](../profiles/canvas-package.md) |
| P1-IO-01 | Leafer 多种位图及 JSON，React Flow 结构状态导出。[导出][leafer-export] · [Save and Restore][xy-save] | SVG 可编辑子集、WebP、资源包已实现，格式边界与资源上限仍按发布清单验收。[SVG 与 WebP](../profiles/svg-webp.md) |
| P1-EXTENSION-01 | Leafer 插件生态，React Flow 组件、Hooks 与回调。[插件目录][leafer-plugins] · [API][xy-api] | Layout、Effect、Importer 与 Exporter 有独立消费证据，继续核对卸载和资产生命周期。[布局](../profiles/layout-plugins.md) · [效果](../profiles/effect-plugins.md) · [I/O](../profiles/io-plugins.md) |
| P1-PERFORMANCE-01 | Leafer 局部更新路径，React Flow 可见元素裁剪配置与大图指导。[源码审计](../wp/WP00/P0/acceptance.md) · [Performance][xy-perf] | 可见需求、预测预取、降级恢复和后台栅格化有候选。真实呈现、GPU 驻留及长稳以 Canvexa 真机门槛为准。[自适应质量](../profiles/adaptive-images.md) |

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
