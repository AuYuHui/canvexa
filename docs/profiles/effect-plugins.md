# P1 Effect 插件

宿主通过 `CanvasEngine.registerEffectPlugin` 安装随应用打包的效果。作者事务在图元上保存插件键、版本、JSON 选项和可选回退。插件可用于只产生一项矢量绘制的矩形和路径等图元，也可用于父容器裁剪内的子图元。匹配版本缺失时使用声明的回退，默认使用图元原有的效果。场景通过 `effectPluginUnavailable` 标出回退。

```ts
import { channelSwapEffect } from '@canvexa/example-card/effect';

engine.registerEffectPlugin(channelSwapEffect);
engine.transaction('Swap red and blue', (tx) => {
  tx.setEffect('card', {
    key: channelSwapEffect.key,
    version: channelSwapEffect.version,
    options: { mix: 1, shadow: true },
  });
});
```

Core 校验同步准备出的效果描述。描述可以指定高斯模糊、投影、预设滤镜、自定义 4 × 5 颜色矩阵或现有混合模式。颜色矩阵保持 Alpha，避免改变透明孔洞与合成边界。插件选项上限为 4,096 个 JSON 字符。局部效果图层与内置效果共用 4,096 单边和 4,194,304 面积上限，按局部画布单位计算。同一已安装版本会复用每个不可变作者配置准备出的数据。注册或投影失败时保留当前有效场景。

渲染、裁剪和导出使用同一份准备结果及扩大后的绘制范围。命中沿用原填充、描边和遮罩。路径手柄预览可以复用准备数据，提交时复核相同效果几何。卸载只切换场景和 Registry 版本，作者配置及已捕获的导出快照保持可用。

## 验证方法

在 Benchmark 进入 **Advanced paint**，导出基线 PNG 后选择 **Apply effect plugin**。Mask 区块和圆角卡片的红蓝通道互换，并重新计算投影边界。使用 **Undo**、**Redo**、**Unload effect plugin**、**Save & reload** 及 **Register effect plugin** 验证一次事务、原画笔回退和重载恢复。用 **Change effects** 复验内置反相和混合模式。[原有绘制样式](advanced-paint.md)

## 双端 Release 模拟器结果

效果事务将文档由版本 1 推进到 2。撤销和重做各推进一次，卸载、重载和再注册均保持版本 4。两端视口和 PNG 的遮罩色由 `(190, 154, 255)` 变为 `(255, 154, 190)`，圆角卡片由 `(233, 120, 55)` 变为 `(55, 120, 233)`。遮罩孔洞的 PNG Alpha 保持 0，两端在卡片轮廓右侧的固定采样区域均有 1,842 个半透明投影像素。

| 像素比较 | iOS 变化像素 | Android 变化像素 |
|---|---:|---:|
| 应用插件后的视口与原画笔 | 120,047 | 79,801 |
| 应用插件后的 PNG 与原画笔 | 31,785 | 31,785 |
| 卸载回退的视口及 PNG 与原画笔 | 0 | 0 |
| 缺少插件时重载后的视口与原画笔 | 0 | 0 |
| 重新注册后的视口与已应用效果 | 0 | 0 |
| 内置效果的旧 Release 基线与当前视口、PNG | 0 | 0 |

iOS 首轮观察到作者版本更新时的截图仍保留上一帧。复验等待实际颜色出现，首张命中截图在触发操作后约 2.3 s 读回，其中包含自动化与截图传输耗时。真机首帧和滤镜资源门槛仍待测量。独立消费应用已从 SDK 归档验证注册、投影和卸载回退。[iOS 记录](../wp/WP04/P1/evidence/ios-effect-plugin.json) · [Android 记录](../wp/WP04/P1/evidence/android-effect-plugin.json)
