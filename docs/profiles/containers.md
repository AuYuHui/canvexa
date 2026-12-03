# Frame 和 Box

公开 SDK 支持通过 `tx.create` 创建 `frame` 和 `box`。两个类型都接收正数 `width`、`height`、可选的 `fill`，以及可选的布尔属性 `clipsChildren`。子节点的局部位置和仿射矩阵使用现有 `transform`，按树顺序绘制。Frame 默认裁剪，Box 默认允许子节点溢出。显式设置 `clipsChildren` 可切换两者的裁剪行为。外部 Registry 定义可通过 `PreparedElement.clip` 提供局部矩形裁剪区，也可把裁剪挂在无可见内容的容器上。

图元保留自身的 `worldBounds` 供几何查询。`worldClipBounds` 和 `clipChain` 描述适用的裁剪区，`isScenePointVisible` 可查询世界坐标是否通过该链。渲染和命中均以每个裁剪拥有者的仿射矩阵应用矩形。拖动容器时，裁剪随容器移动。拖动其子节点时，父裁剪保持原位。

连线在根场景中绘制，端口被裁剪后仍保留文档中的连线归属和端点位置。端点被裁剪时，从可操作端口和重接手柄中排除。已有原位编辑入口要求整个输入区域通过裁剪链，交集不足时给出状态反馈。

## 复现

在 Release Benchmark 进入 **Containers**。左侧 Frame 应裁去橙色矩形溢出的部分，Frame 内斜切的 Box 应与外层裁剪叠加。右侧 Box 应保留绿色矩形在容器外的部分。拖动左侧 Frame 的空白处检查裁剪随父节点移动，拖动橙色矩形检查父裁剪保持固定。点击左下方局部可见的自定义卡片，检查裁剪区外没有挂载原位输入。选中根场景的连线时，仍可看到整条连线和可见端的手柄。

## 双端 Release 验证

| 环境 | 子节点拖动 → 撤销 → 重做、重载 | Frame 拖动中的 Worklet 预览提交 | 初始画布 |
|---|---|---:|---|
| Android API 36 ARM64 模拟器 | `(189, 48)` → `(148, 48)` → `(189, 48)` | 58 | [996 × 872 PNG](../wp/WP04/P0/evidence/android-containers.png) |
| iPhone 18 Pro Max／iOS 27.0 模拟器 | `(187, 48)` → `(148, 48)` → `(187, 48)` | 61 | [1,224 × 1,071 PNG](../wp/WP04/P0/evidence/ios-containers.png) |

两端均在 JS 阻塞期间截图，Frame 和其裁剪已平移，文档仍为 Revision 1。JS 恢复后提交到 Revision 2，预览与提交后的画布像素差为 0。拖动被裁掉的橙色区域会平移相机，文档保持 Revision 1。两端均只显示可见端的重接手柄，局部可见卡片的原位输入被挡在挂载前。未使用裁剪的标准图元场景复验与前次画布逐像素一致。

Android APK SHA-256 为 `3619464ab00687a492d9b8c288f876307c77c74fba4cb84b8b2a00f7b8675fac`。iOS 内嵌 JS SHA-256 为 `a05107daff095063a1af61dae4cff1c649995711b24c16f3fe85628f04e0c99d`。核心测试覆盖仿射嵌套、裁剪变化使旧变换守卫失效、逻辑端口留存以及超出数值域的原子拒绝。原位编辑的屏幕降级与真机测量另行验收。
