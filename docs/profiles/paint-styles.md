# P0 绘制样式

标准 `rect` 接受 `cornerRadii`，可传单个半径或按左上、右上、右下、左下排列的四个数值。相邻半径之和超过边长时，四个半径按同一比例缩小。矩形也支持仅描边。其轮廓、外扩边界和命中共用一份路径，既有纯色矩形继续使用原有描述。

矩形及其余标准路径图元的 `stroke` 可包含 `dash` 和 `dashOffset`。虚线间隔使用局部画布单位，接受 1–32 个值，范围为 0.01–1,000,000。奇数序列重复一次，偏移按周期折回，每条子路径独立起算。截取后的曲线供绘制和命中共同使用。填充与虚线描边各自计算，纯描边的空隙会让指针落到下层。每个形状的路径长度计算和截取分别限制在 16,384 个采样区间和 8,192 个分段，超过预算的事务原子拒绝。

标准矩形、路径类图元、Text、Image、Frame、Box 和 Group 接受 `opacity`，外部定义可通过 `PreparedElement.opacity` 声明。数值范围为 0–1，嵌套容器和元素的值沿树相乘。同一元素内部完成合成后应用有效透明度，兄弟图元依次合成。透明度为 0 时跳过内容绘制、命中和端口提示，文档与根场景连线保留。组内兄弟内容整体隔离后再应用透明度属于 P1。

## 复现

进入 Release Benchmark 的 **Paint styles**。左上矩形包含独立圆角和描边，右上两个矩形的有效透明度分别为 0.25 和 0.5。中间有带偏移的虚线和使用奇数周期的三次曲线，左下为带虚线描边的圆角矩形。右下放置透明度为 0 的矩形。

如果只修改工作区 SDK，先运行 `pnpm --filter @canvexa/benchmark run build-sdk`。本次仅调整核心虚线算法后，Android 常规增量构建复用了 JS bundle。在 `apps/benchmark/android` 运行 `./gradlew :app:createBundleReleaseJsAndAssets --rerun :app:assembleRelease` 可重新打包。

## 双端 Release 验证

| 环境 | 圆角矩形拖动后的坐标 | 初始画布 |
|---|---|---|
| Android API 36 ARM64 模拟器 | `(122, 97)` | [996 × 872 PNG](../wp/WP04/P0/evidence/android-paint-styles.png) |
| iPhone 18 Pro Max／iOS 27.0 模拟器 | `(119, 95)` | [1,224 × 1,071 PNG](../wp/WP04/P0/evidence/ios-paint-styles.png) |

两端检查了圆角外部、方角、填充、虚线实段和空隙，以及透明度为 0 的区域。红色、绿色与重叠区的内部像素分别为 `#4c1119`、`#088b11`、`#46680d`。从圆角外侧、虚线空隙和完全透明区域起拖均平移画布并保持 Revision 1。从虚线实段起拖移动线段并提交到 Revision 2。初始与撤销后、拖动与重做后、重做与 JSON 重载后的画布像素差均为 0。

Android APK SHA-256 为 `9f1b9892fb6d1d4d48b8d90a8d8299203e93b984a1f04ab2dbb0e3cf4f6d5c64`。iOS 内嵌 JS SHA-256 为 `1298fa52ddcd99ad47954983864e58df7c1d441684de181292254f6e9e08af0a`。正式样式性能档仍待验收。 [图片填充验证](image-assets.md)
