# 相机控制和网格

公开 SDK 提供 `getSceneBounds(scene, elementIds?)` 和 `fitCameraToBounds(bounds, viewportDp, paddingDp)`。前者读取投影后的世界边界，包含指定元素的后代，排除完全透明的绘制和位于裁剪包围盒外的内容。旋转裁剪按其世界包围盒保守估算。后者将结果居中，按视口留边和 `1 / 64` 到 `32` 的相机缩放域求解。触及最小缩放时，超宽场景仍居中，超出视口的部分可用平移查看。

Benchmark 的 **Fit All**、**Fit Selection** 和 **Zoom to Source** 经过 UI Worklet 应用到与平移、双指缩放共用的相机。Fit Selection 读取当前选中元素，公开范围查询也接受多个元素 ID。操作要求场景版本仍匹配，原位编辑、拖拽、重接或双指手势期间暂停相机命令。相机操作不写入文档或历史。

**Grid** 在 Graphite 内容绘制前按视口程序化绘制，以世界原点为参考，用双精度取余得到小范围的视口相位。每条线按 DPR 对齐到一个物理像素。级别在 24–72 dp 的滞回区间内保持，跨过阈值 160 ms 后更新。突然缩小时按同一世界周期抽稀以限制线数。

## 双端 Release 模拟器

进入 **M1 SDK**，在初始视口打开并关闭 **Grid**。点选图片后运行 **Fit Selection**，依次运行 **Zoom to Source** 和 **Fit All**。记录画布截图、缩放和文档版本。

| 指标 | Android API 36 ARM64 | iPhone 18 Pro Max／iOS 27.0 |
|---|---:|---:|
| Fit Selection 相对初始缩放 | 5.99× | 6.06× |
| Zoom to Source 相对初始缩放 | 4.68× | 4.71× |
| Fit All 相对初始缩放 | 1.24× | 1.25× |
| 初始网格相邻竖线间距 | 99–100 px | 122–123 px |
| 关闭网格后相对初始画面像素差 | 0 | 0 |
| 操作前后文档版本 | 1 | 1 |

原位编辑期间，双端的 **Fit All** 均显示为禁用，取消后编辑器退出。iOS 模拟器首次打开编辑器时报告焦点超时，重试后通过禁用和取消检查。

Android APK SHA-256 为 `aa34498f98bdc514f46f2af5b0053b856af8537cf0b5c1226fbb86815eda7df4`，iOS 内嵌 JS 为 `c0c50ba8399802b936829183bf3ea189c95c22a1306d97d0da3bdafd34fa9a4d`。网格的真机冷态成本、内容绘制的极端坐标精度和正式性能指标仍待验收。 [原始测量](../wp/WP06/P0/evidence/camera-controls.json) · [Android 网格](../wp/WP06/P0/evidence/android-camera-grid.png) · [Android 适配选区](../wp/WP06/P0/evidence/android-camera-selection.png) · [iOS 网格](../wp/WP06/P0/evidence/ios-camera-grid.png) · [iOS 适配选区](../wp/WP06/P0/evidence/ios-camera-selection.png)

## WP14 惯性与程序化过渡

空白区域平移松手后，Camera 根据屏幕速度按经过时间积分。每轴始终共用一个相机样本，速度半衰期为 95 ms，启动阈值为 40 dp/s，速度上限为 4,000 dp/s，最长 650 ms。Camera 将视口中心限制在每轴 ±1,000,000 世界单位，缩放保持在 `1 / 64` 到 `32`。双指同时平移和缩放时，前一焦点下的世界点移动到当前焦点，达到世界边界时相机按支持域限制。

适配命令从有效相机姿态开始 260 ms 的过渡。过渡按世界中心插值和对数缩放采样，末帧直接采用目标姿态。UI Worklet 在同一帧更新绘制与命中所用的 Camera。触摸、编辑器激活、后台切换和新相机命令可停止不同阶段的运动，停在已采样姿态。适配期间场景版本变化会停止旧目标。启用系统减少动态效果时，适配立即生效，平移松手保持当前姿态。

### Release 模拟器运动结果

两端依次完成 Fit Selection、Zoom to Source 和 Fit All，每条过渡收敛到目标姿态。新的适配从上一条过渡的落点开始。双指缩放与全部相机操作期间，文档保持 Revision 1。

| 指标 | iOS 27.0 | Android API 36 |
| --- | ---: | ---: |
| 三条适配的 Worklet 样本数 | 16 / 16 / 16 | 15 / 16 / 16 |
| JS 阻塞窗口内惯性样本数 | 5 | 21 |
| JS 阻塞窗口内松手后的水平位移 | 2.74 dp | 60.80 dp |
| 新触摸接管后两帧截图像素差 | 0 | 0 |

两端手势录制速度不同。惯性的开始与结束均落在对应的八秒 JS 阻塞窗口内，第二次触摸后画面停止。Android 还验证了后台切换停止惯性，进入原位编辑前停止适配，编辑期间禁用 Fit All。启用系统减少动态效果后适配产生零个过渡样本，松手画面保持稳定，测试结束后已恢复系统设置。

- [构建摘要、相机采样与像素对比](../wp/WP06/P0/evidence/camera-motion.json)
- iOS [惯性结束](../wp/WP06/P0/evidence/ios-camera-inertia.png) · [触摸接管](../wp/WP06/P0/evidence/ios-camera-takeover.png)
- Android [惯性结束](../wp/WP06/P0/evidence/android-camera-inertia.png) · [触摸接管](../wp/WP06/P0/evidence/android-camera-takeover.png)

元素变换动画、真机连续呈现、极端坐标的 GPU 精度和原位编辑的物理交接仍待验收。
