# P1 视频图元与受控播放

`video` 图元使用 `width`、`height`、`assetId`，以及可选的 `posterAssetId`、`label` 和 `placeholder`。视频和封面都引用文档资源账本。未指定封面时，正常画布节点绘制稳定占位。封面沿用图像路径的层级、裁剪和不透明度。PNG、JPEG 与 WebP 使用同一静态封面或占位。剪贴板和离线资源包保留两项资源。

宿主在用户打开播放器时用 `getCanvasVideoTarget(engine, id)` 捕获目标，将它交给 `@canvexa/react-native/video` 的 `CanvasVideoPlayer`。可选入口使用 Expo Video 插件 `58.0.14`，播放器放在屏幕控件区域。控件组件接收原生播放状态、当前位置、时长、首帧事件以及 `play`、`pause`、`seek`。播放器在前台且来源准备就绪后接受播放和跳转。退出前台会暂停，返回需要再次播放。 [Expo SDK 58 Video](https://docs.expo.dev/versions/v58.0.0/sdk/video/)

播放目标由文档身份与代际、元素身份与代际和源资源的版本、内容 ID、URI 组成。同一文档的无关编辑不重开播放器。隐藏、删除、源替换或文档重载使已有目标失效。关闭面板会释放播放器，播放位置和实际帧留在播放器会话。撤销和保存重载保留作者图元及资源。

`CanvasVideoPlayer` 的可选 `muted` 属性控制屏幕播放器的音轨。宿主可以把静音视频与独立音频播放器并用。B07 原生媒体场景在同一轮过载期间采集了双端视频首帧和两条播放时钟。[B07 原生媒体与冻结导出](adaptive-images.md#b07-原生媒体与冻结导出)

## 固定验收输入

在 Benchmark 选择 **Video element**，点按封面非遮挡区域，再选择 **Open player**。绿色矩形保持作者层级并用于核对封面仍通过主画布绘制。**Seek 5 s** 用于验证暂停状态下的跳转。**Replace source**、**Delete**、**Undo**、**Reload** 和 **Missing source** 测试播放来源失效及缺失文件处理。

| 文件 | SHA-256 |
|---|---|
| `clip-1.mp4` | `f309f092210ef17dfb03a6cd25951f84743ad65825881b482ab8f2a61fd9f4dd` |
| `clip-2.mp4` | `6dd34b94b673660a4cd97c20f621b40507a7d4f7cb0c60de003ffc68c36a5e1b` |
| `clip-1-poster.jpg` | `af22ba5d50f68ef6df9c524e470c837cd1bea57db2c255da2ebc01989d432dd7` |
| `clip-2-poster.jpg` | `be497cff74329a87bb6d10176caf552c7369f7b44b3d96c5cc0c6bf13018a87f` |

两个视频沿用仓库的固定 H.264 320 × 180、8 秒测试素材。封面来自相应视频首帧，通过 `ffmpeg -i <输入> -frames:v 1 -q:v 4 <输出>` 生成。

Core 自动测试覆盖源有效性、代际变化、无关变换、隐藏与恢复、静态导出和复制资源。双端真机的原生首帧、Seek、后台恢复和正式性能门槛独立验收。

### Release 模拟器验证

两个平台均渲染 H.264 首帧，暂停后跳转到 5.00 秒，时间码与解码画面一同变化。画布封面与前景矩形在 Seek 前后相差 0 个像素。切换到后台并返回后，播放器保持暂停。播放时换源或删除图元都会关闭播放器。撤销恢复封面，保存重载保持封面并撤销旧播放目标。缺失本地文件触发原生加载错误。

| Release 模拟器 | 暂停 Seek | 播放器区域变化像素 | 返回前台后暂停位置 | 证据 |
|---|---:|---:|---:|---|
| iPhone 18 Pro Max · iOS 27.0 | 3.68 → 5.00 s | 370,870 | 3.26 s | [操作记录](../wp/WP13/P1/evidence/ios-video-elements.json) · [跳转后画面](../wp/WP13/P1/evidence/ios-video-seek-frame.png) |
| Android 16 · API 36 ARM64 | 1.05 → 5.00 s | 266,214 | 1.12 s | [操作记录](../wp/WP13/P1/evidence/android-video-elements.json) · [跳转后画面](../wp/WP13/P1/evidence/android-video-seek-frame.png) |
