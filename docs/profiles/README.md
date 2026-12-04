# Profiles 特性与基准验证索引

本目录按主题归档 Canvexa 全部 **64 份**基准测试、里程碑切片与特性验证档案。文件路径保持稳定，供 [功能矩阵](../feature-parity-matrix.md)、[发布清单](../releases/p0.md) 与 [WP 证据](../wp/WP00/P0/acceptance.md) 直接引用。

## 里程碑与固定基准负载 (13)

| 档案 | 主题 |
|---|---|
| [m0.md](m0.md) | M0 渲染宿主与比较配置 |
| [m1.md](m1.md) | M1 最小闭环实施记录（连线、重接、首次点选） |
| [release-consumer.md](release-consumer.md) | 独立 React Native Release 消费应用与定义热替换 |
| [b01.md](b01.md) | B01 Basic 固定负载 |
| [vector-load.md](vector-load.md) | B02 Standard 与 B06 High Refresh 固定负载 |
| [b03.md](b03.md) | B03 图片负载（10,000 元素 / 100 图） |
| [b03-lod.md](b03-lod.md) | B03 图片 LOD 阈值与滞回 |
| [b04.md](b04.md) | B04 Editor 编辑负载（1,000 元素 / 100 项吸附） |
| [b05.md](b05.md) | B05 Native 原位文本交接 |
| [b09.md](b09.md) | B09 拓扑交互与多选负载 |
| [b10.md](b10.md) | B10 冷启动与首次效果 |
| [b11.md](b11.md) | B11 Text 与 P1 复杂脚本富文本固定负载 |
| [stress.md](stress.md) | 多媒体与 2,000 / 5,000 图元压测 |

## 图元、容器与绘制样式 (7)

| 档案 | 主题 |
|---|---|
| [standard-shapes.md](standard-shapes.md) | P0 标准图元（Rect / Ellipse / Arc / Line / Path / Polygon） |
| [vector-elements.md](vector-elements.md) | P1 Star、Pen 和 Arrow |
| [containers.md](containers.md) | P0 Frame 和 Box 容器 |
| [container-clips.md](container-clips.md) | P1 容器轮廓裁剪与折叠 |
| [paint-styles.md](paint-styles.md) | P0 绘制样式（填充、描边、虚线、圆角、透明度） |
| [advanced-paint.md](advanced-paint.md) | P1 进阶绘制样式（渐变、阴影、遮罩、混合与组隔离） |
| [composite-jsx.md](composite-jsx.md) | P0 Composite JSX 自定义复合图元 |

## 相机、控件、输入、原生宿主与无障碍 (9)

| 档案 | 主题 |
|---|---|
| [camera-controls.md](camera-controls.md) | P0 相机控制、惯性、程序化过渡与无限网格 |
| [camera-widgets.md](camera-widgets.md) | P1 相机导航控件（MiniMap / 滚动条 / 标尺）与巡游 |
| [canvas-widgets.md](canvas-widgets.md) | 画布控件、工具栏、浮层与节点/边工具栏 |
| [canvas-touch.md](canvas-touch.md) | P0 统一画布触摸会话 |
| [pointer-input.md](pointer-input.md) | P1 鼠标、悬停与触控笔压感输入 |
| [runtime-hit.md](runtime-hit.md) | 外部 UI Worklet 命中程序 |
| [native-screen-input.md](native-screen-input.md) | 外部 Native adapter 屏幕文本编辑 |
| [native-screen-controls.md](native-screen-controls.md) | 原生屏幕控件面板（ScrollView / Slider / TextInput / Button） |
| [canvas-semantics.md](canvas-semantics.md) | P0/P1 画布元素语义、键盘导航与无障碍焦点 |

## 编辑、变换、布局与连线图 (12)

| 档案 | 主题 |
|---|---|
| [selection-transform.md](selection-transform.md) | P0 框选、多选变换、网格/边缘吸附与 P1 倾斜变换 |
| [grouping.md](grouping.md) | P0 分组和解组 |
| [group-editing.md](group-editing.md) | P1 嵌套组内编辑 |
| [duplicate-delete.md](duplicate-delete.md) | P0 子树复制和批量删除 |
| [locking.md](locking.md) | P0 元素锁定与编辑代际撤销 |
| [image-crop.md](image-crop.md) | P1 图像和图片填充裁剪 |
| [path-control-editing.md](path-control-editing.md) | P1 内置路径控制点编辑 |
| [custom-control-points.md](custom-control-points.md) | P1 自定义路径控制点 |
| [layout.md](layout.md) | P0 基础布局与绝对锚点约束 |
| [flow-layout.md](flow-layout.md) | P1 容器流式布局（Flex / Wrap / Grid） |
| [smart-guides.md](smart-guides.md) | P1 六向对齐、两轴等距分布与智能参考线 |
| [connector-route-extensions.md](connector-route-extensions.md) | P1 外部连接器路由、路径控制点、拖端口新建与跨组路由 |

## 文字、媒体与动画 (6)

| 档案 | 主题 |
|---|---|
| [text-paragraphs.md](text-paragraphs.md) | P0 多行文本与 P1 富文本、双向段落及自绘选区 |
| [image-assets.md](image-assets.md) | P0 图片填充与异步加载回退 |
| [video-elements.md](video-elements.md) | P1 视频图元与受控播放 |
| [audio-elements.md](audio-elements.md) | P1 音频波形与受控播放 |
| [animated-images.md](animated-images.md) | P1 GIF 与动态 WebP |
| [transform-timeline.md](transform-timeline.md) | P1 元素变换时间线 |

## 自定义扩展与插件 (9)

| 档案 | 主题 |
|---|---|
| [definition-installation.md](definition-installation.md) | P0 定义热更新与 ABI 安装确认 |
| [tool-command-route.md](tool-command-route.md) | P0 外部 Tool、Command 与输入 Route |
| [layout-plugins.md](layout-plugins.md) | P1 布局插件 |
| [effect-plugins.md](effect-plugins.md) | P1 Effect 插件 |
| [io-plugins.md](io-plugins.md) | P1 导入与导出插件 |
| [custom-shaders.md](custom-shaders.md) | P1 自定义 SkSL 着色器 |
| [custom-lod.md](custom-lod.md) | P1 自定义矢量 LOD 与 Picture 缓存 |
| [custom-inspector.md](custom-inspector.md) | P1 自定义元素 Inspector |
| [appearance-timeline.md](appearance-timeline.md) | P1 自定义元素外观与变换时间线 |

## 文档持久化、导出与性能压力 (8)

| 档案 | 主题 |
|---|---|
| [document-autosave.md](document-autosave.md) | P1 文档自动保存与增量存储 |
| [canvas-package.md](canvas-package.md) | P1 系统剪贴板与离线资源包 |
| [export.md](export.md) | P0 PNG 和 JPEG 冻结快照导出 |
| [svg-webp.md](svg-webp.md) | P1 SVG 交换与 WebP 导出 |
| [custom-raster.md](custom-raster.md) | P1 自定义元素 Raster 缓存 |
| [adaptive-images.md](adaptive-images.md) | P1 自适应图像质量、预测预取与 B07 媒体组合 |
| [projection-pressure.md](projection-pressure.md) | B07 场景交接、稀疏增量与录制压力 |
| [raster-pressure.md](raster-pressure.md) | 图像解码与编码数据暂存预算 |
