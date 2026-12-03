# P1 自定义 SkSL 着色器

React Native 宿主通过 `registerCanvasShaderEffect` 安装随应用打包的 SkSL。Skia 在作者运行时编译源码并反射 uniform 名称、分量数和偏移。只有声明的 ABI 与实测布局一致，Core 才激活对应 Registry 版本。注册或校验失败时保留原场景。

```ts
import { registerCanvasShaderEffect } from '@canvexa/react-native';
import { stripeShader } from '@canvexa/example-card/shader';

registerCanvasShaderEffect(engine, stripeShader);
engine.transaction('Apply stripe fill', (tx) => {
  tx.setEffect('card', {
    key: stripeShader.key,
    version: stripeShader.version,
    options: { palette: 'warm', band: 24 },
  });
});
```

程序用于单个有填充的矢量图元，以图元局部坐标取样。描边、透明度、遮罩、祖先裁剪和原有滤镜继续参与合成。文档保存插件键、版本和 JSON 参数，缺少匹配程序时显示作者画笔或声明的效果回退。编译和 uniform 绑定都在作者运行时完成，路径控制点预览复用已准备的 Skia Shader，离屏位图使用冻结快照中的同一程序与参数。

当前支持无子着色器、外部资源、循环和预处理指令的局部 SkSL，最多 4,096 源码字符及 32 个 float 分量，单个 uniform 支持一到四个分量。程序编译缓存上限为 16 项。位图快照复用 PNG、JPEG 和 WebP 导出路径，含 SkSL 的矢量 SVG 导出返回结构化错误。

## 验证方法

在 Benchmark 的 **Path editing** 操作 **Reject invalid shaders**、**Register shader**、**Change shader palette** 和 **Export shader PNG**。用 **Undo**、**Redo**、**Unload shader**、**Save & reload** 和 **Register shader** 验证作者配置和原画笔回退。开启 **Edit path points**，点选路径后拖动控制点，检查着色器是否随预览保持在局部坐标。[路径编辑与负载](path-control-editing.md)

## 双端 Release 模拟器结果

两端均拒绝编译失败的 SkSL 及 uniform 布局不匹配的候选。条纹随局部坐标旋转，孔洞和祖先裁剪保留。视口暖色取样为 `(220, 100, 79)` 和 `(226, 175, 72)`，冷色为 `(73, 177, 156)` 和 `(66, 114, 221)`。PNG 对应取样各 RGB 通道最多相差 1。无匹配着色器时重载和再注册均保持文档版本 4。

| 比较窗口 | iOS 变化像素 | Android 变化像素 |
|---|---:|---:|
| 拒绝无效注册前后 | 0 | 0 |
| 未注册状态重载后与原渐变 | 0 | 0 |
| 重新注册后与原冷色条纹 | 0 | 0 |
| JS 阻塞期间的预览与放手提交后 | 0 | 0 |

JS 阻塞期间记录到 iOS 7 次、Android 14 次路径预览提交。拖动后两端各提交一次作者事务，位姿和条纹颜色保持。独立消费应用从公开 SDK 归档完成类型检查和 Core 安装契约验证。真机首次编译、GPU 预算及完整 M3 验收仍待完成。[iOS Release 记录](../wp/WP04/P1/evidence/ios-custom-shaders.json) · [Android Release 记录](../wp/WP04/P1/evidence/android-custom-shaders.json)
