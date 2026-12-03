# P0 分组和解组

公开事务提供 `tx.group(groupId, elementIds)` 和 `tx.ungroup(groupId)`。分组接受至少两个同父的非连线元素，将恒等变换的 Group 放到最前一个所选元素的绘制位置。子元素保留原顺序、局部仿射矩阵和 pivot。跨越未选元素的非连续选择会作为一个组占据该位置。撤销恢复分组前的交错顺序。

解组将 Group 自身的仿射矩阵乘入子元素矩阵，按原绘制顺序将子元素插回 Group 的位置。键之间空间不足时，仅重排该父级的排序键。解组返回子元素 ID，保留子元素及其后代的身份、已有连接端点与资产引用。元素不再通过 Group 继承不同的透明度时才能解组。矩阵越界、跨父分组以及将连线作为 Group 的直接子元素会被拒绝。一次命令只产生一条历史记录。

## 双端 Release 模拟器

在 **Containers** 开启 **Multi-select**，分别点选主 Frame 和左下含卡片及外连线的 Frame。点 **Group** 后从主 Frame 上拖动整组。点 **Ungroup**，再点画布空白清除子元素选框。撤销解组、重做解组，最后保存和重载。

| 样本 | Android API 36 ARM64 | iPhone 18 Pro Max／iOS 27.0 |
|---|---:|---:|
| 起始、分组、移动、解组、撤销、重做、重载版本 | 1 → 2 → 3 → 4 → 5 → 6 → 6 | 1 → 2 → 3 → 4 → 5 → 6 → 6 |
| 分组前后画布像素差 | 0 | 0 |
| 整组拖动后主 Frame 左上移动 | 70 × 41 px | 54 × 32 px |
| 解组、撤销、重做、重载各自与拖动后画布像素差 | 0 | 0 |

逻辑测试覆盖剪切与镜像矩阵、pivot、连线端点、排序键冲突、撤销重做和越界失败。候选支持同父分组，跨父级移动、锁定、框选、多选变换及正式性能档由后续 WP8 验收覆盖。 [原始测量](../wp/WP08/P0/evidence/grouping.json) · [Android 多选](../wp/WP08/P0/evidence/android-grouping-multiselect.png) · [Android 移动](../wp/WP08/P0/evidence/android-grouping-moved.png) · [iOS 多选](../wp/WP08/P0/evidence/ios-grouping-multiselect.png) · [iOS 移动](../wp/WP08/P0/evidence/ios-grouping-moved.png)

Android APK SHA-256 为 `97076cf3d2ca20451d6d7dabd405a8322c45e2aa5bd22d497450d19356f2c5a5`，iOS 内嵌 JS 为 `522756407088d53d8dc20b5ee74b55ad0cd7ee0e37d209abfe75c7e136ac8736`。
