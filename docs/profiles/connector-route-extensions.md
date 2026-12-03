# 外部连接器路由

第三方包用 `registerConnectorRoute` 登记带命名空间的路径描述。SDK 支持折线、二次曲线和三次曲线，分别校验控制点数量。控制点用端点连线方向和垂直方向的相对比例定义，对应世界坐标限制在画布的有效范围内。端点由当前端口投影给出。每条 Connector 可用 `routeControls` 覆盖默认控制点，变更走同一作者事务。

Core 把已校验的路径描述随 Scene 发布。作者端投影和 UI Worklet 的拖拽、选区变换、重接都调用同一个路径计算函数。安装或卸载使 Registry 版本变化，旧重接基线失效。卸载时以直线呈现并保存原路由键和控制点，重新注册恢复路径。注册表状态无需写入文档或历史。

## 复现

从归档安装独立 Release 应用。第三方的 `@canvexa/example-card/connector-route` 提供一条以两个控制点定义的折线路由。[生成并构建独立应用](release-consumer.md#生成并构建)

1. 使用 **Use custom route**，再用 **Edit waypoints** 修改连线控制点。撤销、重做及 **Save & reload** 后核对画布。
2. 使用 **Unload route** 和 **Register route**，确认画布回退为直线后能恢复原路径。文档版本和 JSON 在两次注册操作期间保持一致。
3. 点 **Stall JS 7 s** 后拖动源卡片。比较阻塞期间的预览画布和事务提交后的画布。
4. 撤销卡片拖动，点击当前连线后拖动目标手柄。先把手柄放到空白，确认取消后原端口和版本保持。再把目标手柄拖到 Alternate card 的输入端口。核对有效候选、重接、撤销重做和重载。

## 双端 Release 模拟器结果

iOS 与 Android 均从仓库外的 SDK 归档加载相同路线。应用修改了路由与控制点，双端撤销、重做和重载均恢复到对应参考帧。卸载插件后画布与初始直线逐像素一致，重新注册后画布与卸载前的自定义折线逐像素一致。卸载与重新注册期间文档保持版本 5，原路由键和覆盖控制点保留。

两端各在两个 7 秒作者 JS 阻塞窗口内截取拖拽与重接预览。拖拽预览和提交后画布均为 0 像素差。有效重接预览呈绿色，提交后的选中连线呈蓝色。按坐标比较采样区内的实色线条，iOS 的 1,566 个像素和 Android 的 1,005 个像素均完全重合。

空白处放下手柄会取消重接，目标与文档版本保持。将手柄重接到 Alternate card 的输入端口只产生一次事务，随后通过撤销、重做和重载回归。修正 iOS 手柄拖拽被误识别为卡片拖拽后，双端均从按下时识别手柄，在放开时重新核对候选。路由同时通过第三方 Tool 提交和 Native 读回。逻辑测试另外覆盖二次／三次曲线、无效控制点和仿射预览。[构建、时间窗口和像素数据](../wp/WP09/P1/evidence/connector-route-extensions.json) · [iOS 原始事件](../wp/WP09/P1/evidence/ios-connector-route-events.jsonl) · [Android 原始事件](../wp/WP09/P1/evidence/android-connector-route-events.jsonl)

## 拖动路径控制点

在独立消费应用点 **Use custom route**，选中折线，然后点 **Edit route path**。方形手柄可沿画布自由拖动。**Done editing path** 返回端点手柄，随后可重新连接端口。单次路径拖动只写入这条连线的 `routeControls`，控点使用端点连线坐标。沿线比例限定在 0–1，垂直比例限定在 −0.5–0.5。合成后的路径、箭头和标签均须在世界数值域内。

Core 的 `connectorControlHandles`、`solveConnectorControl` 和 `commitCanvasConnectorControl` 使用已发布端点。React Native 的 `hitCanvasConnectorControl` 使用屏幕命中容差，绘制与命中读取同一份瞬态路径。手势结束时检查场景版本与元素代际。只有有效改动写入一个作者事务。端点重接后，新端点重新解释已保存的同一组相对控制点。已注册的折线、二次和三次路径共用此求解器。

从仓库外构建的独立双端 Release 应用使用第三方折线路由。在 7 秒作者 JS 阻塞内拖动并释放第一个手柄，截取的画布与作者提交后逐像素一致。移动第二个手柄后，双端逐笔撤销、重做，画面均与对应参考帧逐像素一致。Android 的系统取消让已变化的预览恢复到初始画面，文档维持 Revision 2。

退出路径编辑后，两端都把目标端口重接到 Alternate card，并通过撤销、重做和 JSON 重载。卸载路由后显示直线，重新注册后的画布与重接提交画面逐像素一致。重载及路由安装切换期间文档保持 Revision 11。二次和三次曲线由自动测试覆盖。真机性能待验收。[节点与边工具栏](canvas-widgets.md#p1-节点与边工具栏)

- [独立构建、手势事件及像素统计](../wp/WP09/P1/evidence/connector-path-control-editing.json)
- iOS [JS 阻塞预览](../wp/WP09/P1/evidence/ios-connector-controls-first-preview.png) · [重接结果](../wp/WP09/P1/evidence/ios-connector-controls-reconnected.png)
- Android [JS 阻塞预览](../wp/WP09/P1/evidence/android-connector-controls-first-preview.png) · [重接结果](../wp/WP09/P1/evidence/android-connector-controls-reconnected.png)

## 从端口拖动新建连线

在独立消费应用中点空白处清除选区，再从 Source card 右侧输出端口拖到 Alternate card 左侧输入端口。接近端口时显示候选有效性，合法候选以绿色吸附到真实端口位置，方向错误或容量已满的候选显示橙色。拖到视口边缘会自动平移。松手后选中新建连线，可继续重接、撤销或重做。已选连线的端点手柄优先用于重接。

React Native 在 UI Worklet 使用已发布的有效端口、14 dp 命中半径和相机姿态计算预览。空白处放手、系统取消和第二指接管会撤销未提交预览。Core 的 `commitConnect` 检查发布版本、端口所属元素的代际、可见性和锁定状态，再在一个事务内验证方向和容量。调用方可提供同步业务约束，流程图环路可正常提交。接受回执随作者场景覆盖证明一起消费，场景接手后向同一命令序列确认。

独立双端 Release 模拟器均在作者 JS 阻塞 7 秒期间渲染了已放手的绿色吸附预览，恢复后各产生一次新建事务。预览和提交的实色线条在共同采样列的中心最大相差 0.5 像素。空白处放手和端口满容量保持文档版本。撤销回到空放时的画面，重做与 JSON 重载画面一致。已有连线选中的端点手柄继续支持重接。

双端截图记录了视口边缘平移。Android 额外验证满容量的橙色提示和系统取消，取消后画面恢复且文档保持 Revision 5。发布编译器回归覆盖了端口校验 Worklet 在依赖初始化前捕获函数的首触崩溃。真机生命周期及 B09／REV 压力门槛待验收。

- [独立构建、回执与像素统计](../wp/WP09/P1/evidence/dynamic-port-connection.json)
- iOS [JS 阻塞预览](../wp/WP09/P1/evidence/ios-dynamic-connector-preview.png) · [提交结果](../wp/WP09/P1/evidence/ios-dynamic-connector-committed.png)
- Android [JS 阻塞预览](../wp/WP09/P1/evidence/android-dynamic-connector-preview.png) · [提交结果](../wp/WP09/P1/evidence/android-dynamic-connector-committed.png) · [满容量提示](../wp/WP09/P1/evidence/android-dynamic-connector-invalid-preview.png) · [系统取消](../wp/WP09/P1/evidence/android-dynamic-connector-system-cancelled.png)

## 跨组边界路由

创建连线时可向 `tx.connect` 传入 `{ route: 'group-boundary' }`，已有连线也可在事务中更新路由。路径从端口的实际世界坐标出发，沿端口法线到各自最外侧的独占有界祖先。共享祖先保留为共同范围。若两端都在同一容器几何范围内，路径可以留在容器内。没有合适边界时使用圆角折线。

求解器在容器局部矩形中求交，再在文档根层生成路径。旋转、镜像和倾斜保持端口及边界位置一致。每端沿祖先查找一次，跨边界折线至多三段。端口移动、容器移动和候选重接都用有效场景重新求解，标签、箭头、命中和工具栏跟随同一条路径。自动避障按 P2 的独立门槛验收。

独立消费应用的 **Use group route** 为当前示例建立两个 Frame，保留端口位置并切换连线。拖动 Source card 外侧 Frame 的空白区域可观察出口随容器移动。选中连线后将目标手柄拖到 Alternate card，路径会根据新的祖先重新计算。

双端独立 Release 模拟器均在作者 JS 阻塞 7 秒时采集了容器拖动与重接预览。容器拖动预览和提交画面逐像素一致。重接预览与选中后的提交使用不同颜色，采样区内 iOS 的 770 个实色像素和 Android 的 477 个实色像素分别完全重合。拖动和重接都通过逐笔撤销、重做，重做与 JSON 重载画面一致。Android 的系统取消复原了跨组路径，文档保持 Revision 8。真机和 B09／REV 正式压力门槛待验收。

- [独立构建、回执和画面比较](../wp/WP09/P1/evidence/group-boundary-route.json)
- iOS [容器移动预览](../wp/WP09/P1/evidence/ios-group-route-group-preview.png) · [候选重接预览](../wp/WP09/P1/evidence/ios-group-route-reconnect-preview.png)
- Android [容器移动预览](../wp/WP09/P1/evidence/android-group-route-group-preview.png) · [候选重接预览](../wp/WP09/P1/evidence/android-group-route-reconnect-preview.png) · [系统取消](../wp/WP09/P1/evidence/android-group-route-cancel-restored.png)
