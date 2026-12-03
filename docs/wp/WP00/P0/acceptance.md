# WP00.P0 上游审计与发布配置

本记录对应实施规范 §14.4。P0 功能及签收状态见 [Release Manifest](../../../releases/p0.md)，平台观察覆盖见 [WP01](../../WP01/P0/measurement-coverage.md)。下表记录复用决策，设备交付由各 Feature 的验收用例签收。

## 版本与许可

| 上游 | 锁定版本与源码 | 许可和使用范围 |
|---|---|---|
| Leafer Core 2.3.4 | [`e416702`](https://github.com/leaferjs/leafer/tree/e416702d24d80ffb415db0b3dc44f001cedf998c) | MIT。算法和模块职责参考 |
| Leafer UI 2.3.4 | [`32f360d`](https://github.com/leaferjs/leafer-ui/tree/32f360d150f478811f0f31b96eb34461dd82a05d) | MIT。图元、样式和文字行为参考 |
| Leafer-in 2.3.4 | [`4b94e5b`](https://github.com/leaferjs/leafer-in/tree/4b94e5be5248899c7fe7cad1cb147813d8ac7c78) | MIT。图形编辑、文字编辑和 resize 插件参考 |
| xyflow system 1.0.1 | [`9635a06`](https://github.com/xyflow/xyflow/tree/9635a064f9d44cc10c460e3a0c9ca20ad0852450) | MIT。连接类型、索引、路由和交互技术参考 |
| React Native Skia 3.13.1 | [`13bdf30`](https://github.com/wcandillon/react-native-skia/tree/13bdf30cb2600d750340c2b6f39d45911377e6e7) | npm 包声明 MIT。直接依赖及两处本地原生观测补丁 |

当前依赖锁无 Leafer、Leafer-in 或 xyflow 包。Skia patch 从固定源码干净应用，13 个抽查文件与本地安装逐文件一致。二进制清单为 `binaries-158.1.0`，Skia 标记 `m158a`，Skia 与 RN WebGPU 0.26.0 的 Dawn 提交和补丁名一致。源归档、文件、许可、安装包对应关系和锁文件摘要见 [源码审计证据](evidence/upstream-source-audit.json)。SDK 发布前还需核对最终分发产物中的 Skia、Dawn 及其他传递原生通知文件。

## 能力与落点

| Feature、阶段及验证 | 已核对的上游文件／符号 | 上游约束 | Canvexa 决策及证据 |
|---|---|---|---|
| P0-SCENE-01 · WP2/4/6 · ARC-02–04、FUNC-02 | Leafer `Matrix`、`MatrixHelper`、`Bounds`、`LeafMatrix` | 仿射运算可单独分析。布局分解依赖 Leafer 约定和可变帮助对象 | [Core math](../../../../packages/core/src/math.ts) 使用不可变矩阵和独立数值域，图层派生走 [Scene](../../../../packages/core/src/scene.ts)。[复制与重挂载](../../../profiles/duplicate-delete.md) |
| P0-ELEMENT-01/03 · WP3/4/5 · FUNC-01/02/03 | Leafer `PathConvert`、`PathBounds`、`LeafRender`、Leafer UI `Rect`、`Ellipse`、`Line`、`Path`、`Box`、`Group` | 路径数据和几何可拆阅。图元继承、渲染状态和装饰器与 Leafer 绑定 | [Registry](../../../../packages/core/src/registry.ts) 用 Prepared definitions 投影，Skia 使用统一命中和绘制数据。[标准图元](../../../profiles/standard-shapes.md) · [容器](../../../profiles/containers.md) |
| P0-LAYOUT-01 · WP12 · FUNC-10、REV-19 | Leafer `Layouter.partLayout`、`Watcher`、`LeafMatrix` | 增量更新依赖 Leaf 的变更事件、布局块及 Frame 更新 | [Layout](../../../../packages/core/src/layout.ts) 基于作者约束、度量版本和依赖解析。[基础布局](../../../profiles/layout.md) |
| P0-INPUT-01 / P0-PERFORMANCE-01 · WP6/7/11 · FUNC-05、PERF-01/02 | Leafer `Selector`、`Picker`、`Watcher`、`Renderer.clipRender`、`Platform`、`LeaferCanvas` | 选择器依赖 Leaf 结构和 Canvas 能力。Web canvas 挂接 HTMLCanvasElement、CanvasRenderingContext2D | 使用 RN 单一输入仲裁、可见索引和 Skia 录制。[画布触摸](../../../profiles/canvas-touch.md) · [B03](../../../profiles/b03.md) |
| P0-PAINT-01 · WP4 · FUNC-01/02、PERF-10 | Leafer UI `Fill`、`Stroke`、`fillPathOrText` | 依赖可变 Canvas 状态、混合及文字绘制 API | Registry 生成 Skia 描述，clip、透明度和排序在同一快照消费。[绘制样式](../../../profiles/paint-styles.md) |
| P0-ELEMENT-02 / P0-TEXT-01 · WP4/13 · FUNC-01/11 | Leafer UI `Text`、`TextConvert`、`TextRows` | `TextRows` 使用 `Platform.canvas.measureText`。文字度量及字体栈由宿主实现 | 使用 Skia Paragraph、原生系统编辑器和版本化区块测量。[文字段落](../../../profiles/text-paragraphs.md) |
| P0-EDITOR-01 / P0-NATIVE-01 · WP7/8/13 · FUNC-06/07、REV-09–11 | Leafer-in `Editor`、`EditTool`、`TextEditor`、`resizeWidth` | 图形编辑依赖 App 的层、选择及工具。文字插件创建 `contentEditable`，resize 扩展 Leaf 原型 | UI Runtime 手势与单次文档事务。TextInput 走 EditSession、焦点和平台交接。[选择与变换](../../../profiles/selection-transform.md) · [WP01 原位退出](../../WP01/P0/measurement-coverage.md#真机原位交接信号) |
| P0-EXTENSION-01 · WP3/16 · ARC-09/19、FUNC-03/14 | Leafer Core `Plugin.add` / `Plugin.need`、Leafer UI `Leafer`、Leafer-in 插件入口 | 全局插件表及装饰器共享安装副作用 | 单一 [Registry](../../../../packages/core/src/registry.ts)，版本化定义、安装和卸载进入协议。[公开 Tool、Command 和 Route](../../../profiles/tool-command-route.md) |
| P0-GRAPH-01/02 · WP9 · FUNC-08、PERF-04、REV-04/07 | xyflow `NodeBase`、`EdgeBase`、`getConnectionsFromLookup`、`getConnectedEdges`、`getBezierPath`、`getSmoothStepPath` | 类型及查询可单独分析。路径 API 输出 SVG 字符串且按网页 node/handle 坐标组织 | [连接索引](../../../../packages/core/src/connector.ts)按作者端点及代际， [路由](../../../../packages/core/src/connector-route.ts)输出可供 Skia 和命中共用的几何。[B09](../../../profiles/b09.md) |
| P0-INPUT-01 / P0-CAMERA-01 / P0-SNAP-01 · WP6/8/9 · FUNC-04/05/07/08 | xyflow `XYHandle`、`XYPanZoom`、`XYResizer` | 依赖 DOM 元素及边界。PanZoom/Resizer 还依赖 d3-zoom、d3-drag、d3-selection 等事件模型 | 原生事件和 RN Worklet 处理相机、命中、重接和 resize；作者变换由 Core 事务保存。[相机操作](../../../profiles/camera-controls.md) · [重接验证](../../../profiles/m1.md#拖拽重接回归) |
| P0-PERFORMANCE-01/02 · WP1/11 · ARC-12–18/21/22、PERF-01/05/11/12 | Skia `SkiaGraphiteView`、`SkGraphiteContext`、`JsiSkGraphiteRecording`、`RNSkGraphiteTarget`、`presentRecordings`、`DawnContext::isDeviceLost` | 录制在调用线程执行。view 处理呈现，设备丢失有独立代际，队列消耗会受失效路径影响 | [公开录制 wrapper](../../../../packages/react-native/src/graphite-recording.ts)处理 begin／draw／finish／submit 和 dispose。生产宿主为 GraphiteView，Canvas 是对照。补丁连接 iOS 窗口层和换链纹理探针。[宿主与恢复](../../WP01/P0/acceptance.md) |
| P0-NATIVE-02 / P1 原生媒体与效果 · WP1/4/7/13 · FUNC-06、PERF-08/10/11 | Skia `SkiaView.mm`、`RNSkWindowSurface`、`JsiSkImage`、`JsiSkRuntimeEffect`、iOS podspec 及 Android Gradle | Graphite 经 Metal／Vulkan。Skia 图层和 RN Native 控件由平台合成。图像和着色器能力需要单独核对源、裁剪、呈现及导出 | Native Host 按明示路由和功能阶段交付。P1 音视频以画布 poster／波形及 Expo Audio/Video 播放，动态 GIF/WebP 使用独立解码。[屏幕 Native 控件](../../../profiles/native-screen-controls.md) · [视频](../../../profiles/video-elements.md) · [动态图片](../../../profiles/animated-images.md) |

## Gate 状态

源码和补丁核对已记录，发布配置按 [设备、负载与预算](release-profile.md) 跟踪。当前样本可定位已有证据和剩余缺口。资源总量、设备边界、冷态和原位交接的正式发布门槛待签收。
