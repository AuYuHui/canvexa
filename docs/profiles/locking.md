# P0 元素锁定

`tx.setLocked(elementIds, locked)` 支持单项或批量操作。锁定存入作者文档，旧 JSON 缺少该字段时仍可编辑。锁定沿子树继承。带有锁定后代的祖先不能用于间接移动、改写或删除该子树，同层的其他可编辑节点可以继续编辑。对象保持可见、可选和可用于相机适配。

锁定也保护现有端口绑定。涉及锁定端口的连接、重接、删除及自动清理会被拒绝。已有连线继续绘制，未锁定的一端可以独立重接。锁定连线本身会撤销整条连线的编辑资格。

锁定生效时，提交结果的 `revoked` 包含变更编辑资格的旧元素代际，包括继承锁定的后代及受限制的祖先。旧拖拽命令和文本路由失效。撤销或解锁时分配新的编辑代际，旧命令和输入回调继续失效。逻辑测试覆盖继承、批量解锁、旧请求、历史、端口和 JSON。

## 双端 Release 模拟器

在 **M1 SDK** 开启 **Multi-select**，点 Source card 后用 **Select Group** 选择带连线的卡片组。锁定后尝试拖动，再点选组内元素和连线。撤销锁定、重做、保存重载，再解锁并拖动整组。

| 检查 | Android API 36 ARM64 | iPhone 18 Pro Max／iOS 27.0 |
|---|---:|---:|
| 初始、锁定、尝试拖动、撤销、重做、重载、解锁、拖动版本 | 1 → 2 → 2 → 3 → 4 → 4 → 5 → 6 | 1 → 2 → 2 → 3 → 4 → 4 → 5 → 6 |
| 锁定拖动与重载后的画布相对初始像素差 | 0 | 0 |
| 撤销锁定后，源端／目标端重接手柄区域像素差 | 816 / 798 | 1,031 / 999 |
| 重接手柄区域外像素差 | 0 | 0 |

锁定期间，文本编辑、删除、复制和解组按钮禁用。选择继承锁定的子元素时无法直接切换其锁定状态。撤销锁定后，两端重接手柄恢复。解锁后可以拖动整组，Source card 的局部矩阵继续由原作者数据保存。 [原始测量](../wp/WP08/P0/evidence/locking.json) · [Android 锁定](../wp/WP08/P0/evidence/android-locking-locked-wire.png) · [Android 撤销](../wp/WP08/P0/evidence/android-locking-unlocked-wire.png) · [iOS 锁定](../wp/WP08/P0/evidence/ios-locking-locked-wire.png) · [iOS 撤销](../wp/WP08/P0/evidence/ios-locking-unlocked-wire.png)

Android APK SHA-256 为 `6f4fc36ba8ddfbdd558c72a92ad78083d684e4dcaf8f36e1460299df61b314a2`，iOS 内嵌 JS 为 `12b500871b74bfdd7d12791fd0305163b67baef085a422bb07c60d92331eafd5`。真机上活跃原生编辑器收到外部锁定后的交接时序和大场景预算仍待验收。
