# 自定义元素外观与变换时间线

Draw 和 Composite 图元可以保存一条外观时间线，单独播放或与变换时间线使用同一播放时钟。外观关键帧按时间累计应用属性补丁，也能替换元素原有效果的参数。开始播放前，Core 验证关键帧的属性 Schema、效果 ABI 及相同的几何、端口、命中区域和语义，再由 React Native 宿主预录制局部 Picture。

```ts
import { appearancePanel } from '@canvexa/example-card/appearance';
import { prepareCanvasAppearance, previewCanvasAppearance } from '@canvexa/react-native';

engine.register(appearancePanel);
engine.transaction('Create animated panel', (tx) => {
  tx.create({ id: 'panel', type: appearancePanel.type });
  tx.setAppearanceAnimation('panel', { frames: [
    { atMs: 800, props: { face: '#245c9d' } },
    { atMs: 2_000, props: { face: '#96387a' }, easing: 'ease-in-out' },
  ] });
});

const program = prepareCanvasAppearance(engine, 'panel');
const preview = program && previewCanvasAppearance(program, 1_400);
```

宿主将采样结果传入 `SdkRenderFrame.appearance`，并可在同一帧提供变换采样。Skia 在同一场景层级和祖先裁剪下按预乘颜色混合相邻外观 Picture。渲染、输入与端口位置使用当前有效变换。播放预览、暂停和 Seek 保留原文档版本。导出与历史读取作者已提交的场景。

播放结束调用 `engine.commitAppearanceTimeline`。该命令核对元素代和场景版本，再把末帧属性、效果参数及可选最终变换作为一笔历史提交。手势接管时以可见矩阵作为变换起点，取消同一场次的外观预览。取消或退到后台恢复已提交外观。

当前范围为一个有界源覆盖矢量图元及最多八个作者关键帧。单帧最多 64 条绘制指令和 512 个路径段。图形变形、媒体、文字编辑、原生输入和自定义实时命中使用各自的能力契约。投影后交叉混合层超过 262,144 像素时显示邻近关键帧。Benchmark 的 **Appearance timeline** 使用外部 Composite 面板、Bezier 连线、路径、弹簧和旋转关键帧。

## Release 模拟器验证

两端 Seek 到 1,400 ms 时，面板取样由 RGB `(48, 73, 130)` 变为 `(93, 74, 140)`，连线随端口移动，文档保持版本 1。取消恢复原像素和作者属性。拖动从 Seek 得到的可见矩阵接管，同次交互恢复已提交外观。

在 8 秒 JS 阻塞窗口中，iOS 提交 86 次画布预览，Android 提交 111 次。末帧分别在阻塞开始后 1,417 ms 和 1,850 ms 提交。JS 恢复后，最终外观与位姿共提交一笔。末帧预览、提交、重做和重载的面板内部及连线采样区逐像素一致。重载关闭了选区控件。

独立消费项目从公开 SDK 归档通过类型检查并生成双端生产 Hermes bundle。同一 Android Release 构建通过原有变换时间线的 Seek、取消和播放提交回归。真机帧预算、GPU 资源峰值及正式验收仍待完成。[iOS 记录](../wp/WP14/P1/evidence/ios-appearance-timeline.json) · [Android 记录](../wp/WP14/P1/evidence/android-appearance-timeline.json)
