# P0 复制和批量删除

公开事务 `tx.duplicate(elementIds, worldOffset?)` 为所选子树分配新 ID，返回复制后根节点及原 ID 到新 ID 的映射。重复或被所选祖先覆盖的 ID 只处理一次。子节点保留原局部仿射、属性以及版本，资产沿用同一文档内的引用。偏移通过父级矩阵换算到作者坐标，只应用在复制根节点上。副本插在对应原节点之后，排序键空间不足时重排受影响父级的排序键。

两端都属于复制集合的连线会随子树复制，端点改绑到新 ID。显式选择连线时，已复制的端点重新绑定，集合之外的端口沿用原关联，自由端点按世界偏移移动。端口超容量和仿射越界由事务整笔拒绝。

`tx.removeMany(elementIds)` 一次删除有效选择、后代和关联连线，并撤销被删元素的身份。保留资产记录，各项变更在一条历史记录里，可一次撤销。原有单项删除走同一逻辑。

## 双端 Release 模拟器

在 **M1 SDK** 开启 **Multi-select**，点 Source card 后用 **Select Group** 选中带连线的卡片组。依次复制、删除、撤销、重做和再次撤销，然后保存重载。选中复制组并拖动，确认复制连线随端口更新。Benchmark 为复制根节点使用 `[32, 28]` 世界单位偏移。

| 检查 | Android API 36 ARM64 | iPhone 18 Pro Max／iOS 27.0 |
|---|---:|---:|
| 初始、复制、删除、撤销、重做、再撤销、重载、拖动版本 | 1 → 2 → 3 → 4 → 5 → 6 → 6 → 7 | 1 → 2 → 3 → 4 → 5 → 6 → 6 → 7 |
| 删除与重做画面各自相对初始像素差 | 0 | 0 |
| 撤销与重载画面各自相对复制样本像素差 | 0 | 0 |
| 复制连线所在区域新增像素 | 1,581 | 2,394 |
| 复制组移动后同一区域像素差 | 1,581 | 1,764 |
| 复制与移动后原连线采样区域像素差 | 0 | 0 |

逻辑测试覆盖剪切与镜像父级下的世界偏移、资产引用、未知元素保留、有容量端口、自由端点、越界拒绝、排序键冲突、跨选区连线的删除和撤销。大场景预算、锁定状态下的编辑以及正式设备档仍待验收。 [原始测量](../wp/WP08/P0/evidence/duplicate-delete.json) · [Android 复制](../wp/WP08/P0/evidence/android-duplicate-delete-copy.png) · [Android 移动](../wp/WP08/P0/evidence/android-duplicate-delete-moved.png) · [iOS 复制](../wp/WP08/P0/evidence/ios-duplicate-delete-copy.png) · [iOS 移动](../wp/WP08/P0/evidence/ios-duplicate-delete-moved.png)

Android APK SHA-256 为 `47ad610f724fd286d420f65a86d2f22a99da0e0c7fa70122669ff1c0f86787eb`，iOS 内嵌 JS 为 `1b5a14b5fb092be5d8d0255bf412f232d1600b2d10f6b0657f4ca97543632f48`。
