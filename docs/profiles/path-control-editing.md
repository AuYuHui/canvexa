# 路径控制点编辑

Core 对可编辑的内置 `path` 暴露路径控制点。`pathControlHandles` 将各子路径的起点、片段的终点和二次、三次 Bézier 控制点投影至世界坐标。`solvePathControl` 用目标的有效仿射矩阵将指针换回局部坐标，并重新计算路径、虚线和局部绘制边界。`commitCanvasPathControl` 复用同一求解器，校验 SceneStamp、元素代际、锁定和起点裁剪。一次有效放手产生一次作者事务。撤销、重做和 JSON 重载保留作者几何与原绘制样式。

React Native 在 `prepareCanvasScene` 开启 `selectionTools` 时投影路径资格。`hitCanvasPathControl` 以 14 dp 容差选取可见控制点。`SdkRenderFrame.pathControls` 使用交互层绘制方形锚点、圆形切线控制点和连线，拖动时在相同层序及祖先裁剪下替换该路径的绘制。导出继续使用已提交文档。

候选支持纯矢量内置路径、固定仿射层级、渐变、虚线和矢量裁剪。图像填充、依赖内在尺寸重新布局的路径和扩展定义控制点仍待接入。超出局部坐标、世界坐标或效果预算的拖动会被拒绝。

## 复现

进入 Benchmark 的 **Path editing**，开启 **Edit path points**，点选渐变路径。向右上拖动第一条二次 Bézier 的圆形控制点，观察渐变、虚线和控制线同步变化。用 **Stall JS 8 s** 可在作者线程被占用时重复此操作。松手后用 **Undo**、**Redo** 和 **Save & reload** 检查历史及重载。

## 双端 Release 模拟器

测试图元带旋转、渐变、半透明虚线和 Frame 裁剪。iOS 在 JS 阻塞期间提交了 31 帧路径预览，Android 提交了 36 帧。两端的移动都产生一次作者事务，路径的元素矩阵保持原位。

| 视口对比 | iOS 变化像素 | Android 变化像素 |
| --- | ---: | ---: |
| 移动前与 JS 阻塞期间的预览 | 19,429 | 13,328 |
| 阻塞期间的预览与最终提交 | 0 | 0 |
| 移动前与撤销后 | 0 | 0 |
| 提交与重做后 | 0 | 0 |
| 提交与 JSON 重载后 | 0 | 0 |

Android 另外通过系统 `MotionEvent.CANCEL` 取消一段活动拖动。文档保持 Revision 1，视口与初始状态为 0 像素差。220 项自动测试通过，包括二次、三次 Bézier 地址、虚线预览与提交一致、裁剪外控制点拒绝、版本冲突、坐标边界和锁定保护。[构建摘要、事件和裁剪后的原始视口](../wp/WP08/P1/evidence/path-control-editing.json)

倾斜、组内隔离编辑、图像裁剪工具、扩展定义控制点及真机性能预算仍待验收。
