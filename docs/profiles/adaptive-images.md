# 自适应图像质量和预测预取

`GraphiteCanvas` 的 `imageDemand` 让宿主按视口管理静态图片。宿主将 `ImageCache` 的快照传给 `frame.content.imageAtlas`，并把 `onDemand` 给出的可见键、原图升级键和预测键送回同一个缓存。回调带完整场景戳，宿主用它核对当前场景后再更新请求。`onDrawTier` 提供实际提交帧中的图片、原图和占位计数。

```tsx
import { GraphiteCanvas, type CanvasImageDemand } from '@canvexa/react-native';
import { imageRequests, sameCanvasSceneStamp } from '@canvexa/react-native/interaction';

function onDemand(demand: CanvasImageDemand) {
  const { scene, document } = engine;
  if (!sameCanvasSceneStamp(demand.stamp, scene.stamp)) return;
  cache.sync(
    imageRequests(scene, document, demand.originals, new Set(demand.required)),
    imageRequests(scene, document, [], new Set(demand.prefetch)),
  );
}

<GraphiteCanvas frame={frame} onFault={onFault} imageDemand={{ onDemand }} />;
```

预取加载器收到 `prefetch` 优先级时只读取 `thumbnailUri`，并把成功解码的结果标记为 `thumbnail: true`。可见请求可按原有规则回退到源图，异步资源到达通过缓存快照刷新画面。参见 [Benchmark 图像加载器](../../apps/benchmark/src/sdk-images.ts)。

## 调度与资源预算

- UI Worklet 最多每 48 ms 根据视口平移估计未来 240 ms 的位置，预测偏移限制在视口各轴尺寸的 55%。反向平移更新预测，静止 180 ms、缩放变化超过 3% 或资源策略退出正常档时清理旧预测。扫描最多检查 1,024 个候选图元，应用预览仿射和祖先裁剪后选可见图片。
- 同时最多保留四个预测键和一个在途预取，启动时给可见请求留一个工作槽。单条解码结果最多 512 KiB，预取像素总额取 2 MiB 和总缓存预算八分之一中的较小值。编码暂存单条取 512 KiB 和总暂存预算四分之一中的较小值，有等待请求或空间不足时放弃预取。可见解码可回收预取条目。
- 预测结果在进入可见集前只更新资源统计。裁剪范围之外的资源退出需求后取消加载，仍在解码的资源持有预算至异步任务结束。可见的画面按已准备的原图、缩略图或占位显示，几何、裁剪、命中和文档事务保持一致。

## 质量状态

Graphite 待提交帧达到 2、编码暂存出现等待，或可见图片仍待加载且解码预算使用率达到 90% 时计入压力。回退期间优先使用已就绪的缩略图，对缺少缩略图的图片继续使用已加载的源图。可选的 Raster 缓存暂停新批次，已准备的资源继续由原调度管理。

| 状态 | 进入与退出条件 | 图像调度 |
| --- | --- | --- |
| `normal` | 初始状态或恢复完成 | 根据实际绘制密度与驻留时间升级原图，允许预测预取 |
| `pressure` | 压力连续 80 ms | 优先缩略图，暂停预测和原图升级 |
| `saturated` | 同一轮压力连续 560 ms | 保持压力档，报告持续饱和 |
| `recovering` | 当前压力档至少驻留 250 ms，且队列低水位连续 200 ms | 保持可见图片，等待可见请求完成；至少驻留 180 ms 后回到正常档 |

低水位要求 Graphite 待提交帧小于 2、编码暂存无等待，以及可见请求已完成或解码预算使用率降至 78%。持续压力保持缩略图档，恢复后原图仍按密度策略升级。`onDemand` 报告档位和压力采样，Benchmark 展示档位和实际绘制计数。

同一 `GraphiteCanvas` 启用动态图片时，压力、饱和及恢复中三个状态将每个可见 GIF／WebP 的解码间隔下限设为 320 ms。当前解码帧继续参与合成，较长的作者帧时长继续生效。回到正常档后以源文件帧时长调度。`animatedImages.onFrame` 可采样已发布的动画资源、更新的资产 ID 与当时的降频状态。

## B07 图像资源子场景

**Adaptive images** 包含 10,000 个元素。沿图片带平移产生预测预取，三个视口外的导出图片共享生产图像缓存的编码暂存预算，形成可控、可解除的等待压力。用它验证缩略图命中、压力期间的连续显示、及原图恢复。真实设备上与音视频和重效果组合的吞吐、持续过载目标及资源峰值留待 B07 正式验收。

## Release 模拟器验证

以 1,650 ms 平移进入下一组图片，每端均有一次已解码的预测缩略图命中。停稳后，对三个导出资源同时发出请求，使用 144 KiB 编码暂存和 24 MiB 解码预算。双端均在实际出现 1 个编码暂存等待项后，依次到达 `pressure`、`saturated`、`recovering` 和 `normal`。

| 核对项 | iOS | Android |
| --- | ---: | ---: |
| 进入视口时命中已预取缩略图 | 1 | 1 |
| 饱和期实际绘制 | 2 张缩略图，0 占位 | 2 张缩略图，0 占位 |
| 恢复后实际绘制 | 2 张原图，0 占位 | 2 张原图，0 占位 |
| 恢复后与同视口原图基线的像素差 | 0 | 0 |

同一 Android APK 的 B03 原有图像路径加载了全部 100 张图片。工作区外使用公开 SDK 归档的消费应用通过类型检查并生成双端生产 Hermes bundle。[iOS 记录](../wp/WP11/P1/evidence/ios-adaptive-images.json) · [Android 记录](../wp/WP11/P1/evidence/android-adaptive-images.json)

## B07 动态图片与重效果组合

**B07 mixed pressure** 保留 10,000 个文档元素和共享编码暂存压力，增加同一画布内的 GIF 与动态 WebP、祖先裁剪和八层模糊、阴影及 Screen 混合。两张静态图片用来观测缩略图回退，动态图片用来观测降频期间的帧发布。**Change mark**、**Undo** 和 **Reload** 走同一文档事务和 JSON，以便核对压力往返中的作者状态。

双端 Release 模拟器各记录到三次受限 GIF 帧发布和一次受限 WebP 帧发布。受限 GIF 的相邻发布间隔为 iOS 334.0／633.3 ms、Android 333.9／451.3 ms。饱和时两个静态图片区域使用缩略图，两个动态图片区域继续合成，占位计数为 0。恢复后，静态图片采样区域与正常基线逐像素一致。下方效果采样区域在饱和与恢复后也与基线逐像素一致。

同一 UI Worklet 时钟中，两端在 `saturated` 区间各提交一次标记编辑，质量恢复后 JSON 重载读回该标签与文档版本。另复验正常档的编辑、撤销与重载，以及 Android 独立动画页的加载与暂停。[iOS 组合记录](../wp/WP11/P1/evidence/ios-b07-mixed.json) · [Android 组合记录](../wp/WP11/P1/evidence/android-b07-mixed.json)

## B07 原生媒体与冻结导出

**B07 native media** 在保留 10,000 元素、GIF／WebP 与八层效果的负载中加入 H.264 图元和 PCM 音频图元。画布绘制静态封面与波形，显式打开的公共视频与音频播放器在屏幕控件区运行。视频播放器静音，独立音频播放器输出声音。**Export PNG** 用 `CanvasExporter` 冻结三个离屏图元，经共享图像缓存加载源图，再由独立 Skia 工作线程完成 PNG。

| Release 模拟器观测项 | iOS | Android |
| --- | ---: | ---: |
| 饱和区间 | 933 ms | 950 ms |
| 饱和期间采到的视频时钟进展 | 0.800 s | 0.802 s |
| 饱和期间采到的音频时钟进展 | 0.599 s | 0.803 s |
| 首个 PNG 导出 | 2,624 ms | 2,655 ms |

两端在实际暂存排队进入饱和后均拒绝了第二个导出请求并返回 `EXPORT_BUSY`，首个任务继续完成 `310 × 48` 的 PNG。质量恢复后的五个图像区域含两张原图，整轮占位为 0。另验证取消返回 `EXPORT_CANCELLED`、随后重试成功，以及 JSON 重载使旧视频和音频目标失效。iOS 独立视频页通过首帧与暂停后 Seek 到 5.00 秒的回归。真机音讯连续性、GPU 呈现和 30 分钟长稳仍待正式验收。[iOS 原生媒体记录](../wp/WP11/P1/evidence/ios-b07-native.json) · [Android 原生媒体记录](../wp/WP11/P1/evidence/android-b07-native.json)
