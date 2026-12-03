# P0 标准图元

通过 `CanvasEngine.transaction` 内的 `tx.create` 创建图元，`type` 和 `props` 进入文档 JSON。已有的 Rect 与新增图元共用仿射变换、事务、撤销、重做和保存入口。Release Benchmark 的 **Standard shapes** 从公开 SDK 创建固定场景。

| `type` | 几何属性 | 默认绘制 |
|---|---|---|
| `rect` | `width`、`height` | 纯色矩形 |
| `ellipse` | `width`、`height` | 纯色椭圆 |
| `arc` | `width`、`height`、`sweepAngle`，可选 `startAngle` 和 `closure` | 开口描边 |
| `line` | `from`、`to` | 圆端点描边 |
| `path` | `contours`，每条子路径包含 `from`、`segments` 和可选 `closed` | 描边 |
| `polygon` | `points` | 闭合填充 |

圆弧的零度沿局部 x 轴正向，以度为单位，正角度沿画布顺时针。扫过角非零且绝对值不超过 360°。`closure` 支持 `open`、`chord` 和 `pie`。椭圆与圆弧用跨度不超过 90° 的三次曲线段表达。路径段支持 `line`、`quad`、`cubic`。闭合路径使用最后一个端点到首点作为闭合边。开放路径的填充按闭合区域计算，描边仍保留开口。

新增图元接受 `fill` 和 `stroke: {color, width}`，线段使用描边。`fillRule` 支持 `nonzero` 和 `evenodd`。路径支持 1–16 条子路径，每条最多 128 段，总计最多 512 段。多边形支持 3–129 个点。曲线导数的极值点计入局部边界，圆端点及圆角连接的描边计入外扩。核心 `hitTest` 和 Graphite Worklet 使用同一填充规则和描边几何。世界边界经过现有仿射与数值域校验。

## 复现

从 **Standard shapes** 进入。初始文档显示 `Revision 1 · Source 44, 50`。从源椭圆中心拖动后，检查源坐标随提交更新。依次执行 **Undo**、**Redo** 和 **Save & reload**。重新进入场景后，从中间黄色复合路径的孔洞内起拖，文档应保持 `Revision 1`，画布随手势平移。

## 双端 Release 验证

| 环境 | 椭圆拖动 → 撤销 → 重做、保存重载 | 初始画布 |
|---|---|---|
| Android API 36 ARM64 模拟器 | `(111, 98)` → `(44, 50)` → `(111, 98)` | [996 × 872 PNG](../wp/WP04/P0/evidence/android-standard-shapes.png) |
| iPhone 18 Pro Max／iOS 27.0 模拟器 | `(107, 95)` → `(44, 50)` → `(107, 95)` | [1,224 × 1,071 PNG](../wp/WP04/P0/evidence/ios-standard-shapes.png) |

每端均在画布内核对 9 个像素点，包括各种图元和复合路径孔洞。初始与撤销后、拖动提交与重做后、重做与 JSON 重载后的画布像素差均为 0。孔洞内起拖保持 Revision 1，截图确认画布发生平移。公开接口测试另覆盖了带反射与倾斜的嵌套矩阵、正负扫角、填充规则、描边边界及非法几何拒绝后的文档状态。

Android APK SHA-256 为 `74be89bf4a0742016d54ddf83f5a12c122716ce76a03087ce295b2107764c021`。iOS 内嵌 JS SHA-256 为 `b521560c243f67cbcd8cbd7a5e4fbdb6812b44653916098cf64e9b4b7f78475f`。样本覆盖基础填充与描边，虚线、独立圆角、图片填充和裁剪继续由 WP4 验收。
