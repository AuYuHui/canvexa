# 组内编辑

在 Benchmark 打开 **Group editing**。选中橙色矩形，点 **Select Group**，再点 **Enter group** 进入 `assembly`。选中蓝色矩形并重复两步，可进入内层 `detail`。工具栏显示当前组路径。**Exit group** 返回上一级并选中刚退出的组。

当前组的后代可参与点击、拖动、框选、吸附和编辑。场景仍按作者顺序绘制。组外图元保持可见，位于前景的组外图元会挡住其下方的命中。祖先裁剪同样作用于组内命中。父组选择止于当前编辑范围，辅助功能列表与其动作也使用同一范围。新建笔画及整画布操作在退出组后使用。撤销、重做和保存重载可在组内执行。

React Native 的公开交互入口提供 `enterCanvasGroupScope`、`resolveCanvasGroupScope` 和 `canvasGroupAllows`。宿主可把范围交给 `hitSdkScene`，并把当前组传给 Core 的 `projectCanvasSemantics`。场景发布后，按文档代际、组元素代际和父子关系重建范围。内层组失效时返回路径上仍有效的祖先。保存重载开始新文档代际，编辑范围随之清除。子元素移动仍走原有事务，关联连线按跨组依赖重算。

## 双端 Release 模拟器证据

在 `assembly` 中框选覆盖组内外的区域，得到四个组内图元。点击前景遮挡物和组外椭圆均保持空选区。进入 `detail` 后，点击外层兄弟图元和超出祖先裁剪的部分也保持空选区。辅助功能列表中的两项对应内层卡片和矩形。返回全画布后可重新点选外部椭圆。

在作者 JS 阻塞 8 秒期间拖动内层卡片。裁剪保持有效，组外连线随卡片更新。松手后作者只接受一次移动，文档由 Revision 1 推进到 2。双端撤销、重做到 Revision 4 后重载，保存的位姿保留，组编辑状态清除。

| 平台 | JS 阻塞期间预览提交 | 进入外层／内层组时的画布像素差 | 预览与提交的画布像素差 | 跨组连线填色变化像素 |
| --- | ---: | ---: | ---: | ---: |
| iOS 27.0 | 17 | 0 / 0 | 0 | 2,412 |
| Android API 36 | 30 | 0 / 0 | 0 | 1,732 |

两端撤销画面与初始画面逐像素一致，重做和重载画面与提交画面逐像素一致。双端真机输入、系统读屏和正式性能预算待验收。

- [构建摘要、原始事件和像素统计](../wp/WP08/P1/evidence/group-editing.json)
- iOS [组内预览](../wp/WP08/P1/evidence/ios-group-edit-preview.png) · [提交结果](../wp/WP08/P1/evidence/ios-group-edit-committed.png)
- Android [组内预览](../wp/WP08/P1/evidence/android-group-edit-preview.png) · [提交结果](../wp/WP08/P1/evidence/android-group-edit-committed.png)
