# 独立 React Native Release 消费应用

WP16 用独立 Expo 工程验证 SDK 打包和集成。应用从三个本地归档安装 `@canvexa/core`、`@canvexa/example-card` 与 `@canvexa/react-native`。Core 持有 Document、Registry、事务和历史。示例包提供通过 Canvas JSX 定义的卡片。React Native 包提供场景预处理、Graphite 宿主和 UI Worklet 交互入口。

## 生成并构建

在 Canvexa 根目录执行以下命令。生成目录应位于工作区之外，由脚本创建。工程使用 Expo 58.1.0、React Native 0.88.1 和上游 Skia 3.13.1。

```sh
scratch=$(mktemp -d "${TMPDIR:-/tmp}/canvexa-consumer.XXXXXXXX")
bash examples/react-native-consumer/materialize.sh "$scratch/app"
cd "$scratch/app"
pnpm install
pnpm typecheck
npx @expo/agent-cli@1.0.38 prebuild --no-install
```

在 macOS 上构建 iOS 模拟器 Release。用 `xcrun simctl list devices booted` 查询目标。

```sh
cd "$scratch/app/ios"
pod install --no-repo-update
xcodebuild -workspace CanvexaConsumer.xcworkspace -scheme CanvexaConsumer \
  -configuration Release -destination 'platform=iOS Simulator,name=iPhone 18 Pro Max,OS=27.0' \
  ONLY_ACTIVE_ARCH=YES CODE_SIGNING_ALLOWED=NO -derivedDataPath "$scratch/ios-build" build
```

构建 Android arm64 Release。两端应用标识均为 `dev.canvexa.consumer`。

```sh
cd "$scratch/app/android"
./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a \
  '-Dorg.gradle.jvmargs=-Xmx6g -XX:MaxMetaspaceSize=1g -Dfile.encoding=UTF-8'
```

## 验证流程

1. 启动 Release 应用，确认两张外部卡片、连线与初始文档版本 1。点选 Source card，再将它向右下拖动。检查卡片和连线一起移动，文档仅增加一个版本。撤销应恢复原坐标，重做应重现拖动后的位置。
2. 选择 **Edit label**，在系统输入框修改标签。**Cancel** 应保留原值与版本，**Done** 应提交一次。使用 **Save & reload** 验证 JSON 往返与画布复现。
3. 使用 **Unload extension** 检查未知类型回退。卡片的作者属性、版本和位置应保留。**Register extension** 应恢复原画面。重复注销与注册。
4. 使用 **Remove source** 检查卡片与绑定连线一起删除。撤销应恢复这两个元素。使用 **Load v1** 加载历史格式，确认 `Legacy card` 以 v2 定义渲染。

## 验证结果

iPhone 18 Pro Max（iOS 27.0）模拟器与 Android API 36 arm64 模拟器均安装并启动带内置 Hermes bundle 的 Release 应用。三个归档从独立工程的 `node_modules/.pnpm` 解析，示例卡片和 React Native 宿主解析到同一个 Core。

两端的首次拖动均只产生一个文档版本，连线区域随卡片位置更新。取消文本草稿保留文档版本 4，提交标签产生版本 5。两轮卸载与注册都保留作者数据，并从未知类型回退恢复画布。删除卡片同时删除绑定连线，撤销恢复两者。加载 v1 文档后，卡片以 v2 格式显示 `Legacy card`。重启应用重新创建初始样例。

| 画布比较 | iOS 变化像素 | Android 变化像素 |
|---|---:|---:|
| 拖动前后，仅比较连线区域 | 1,238 | 897 |
| 提交标签前后 | 5,495 | 3,765 |
| 保存并重载前后 | 0 | 0 |
| 卸载前与重新注册后，两轮各自比较 | 0 | 0 |
| 删除前与撤销并重新点选后 | 0 | 0 |

Benchmark 也通过双端 JavaScript 打包。Android Benchmark Release 启动后，M1 GraphiteView 在文档版本 1 显示原始卡片和连线。

[构建哈希、文档与注册版本、截图测量](../wp/WP16/P0/evidence/independent-consumer.json) · [iOS 初始画布](../wp/WP16/P0/evidence/frames/ios-initial.png) · [Android 初始画布](../wp/WP16/P0/evidence/frames/android-initial.png)

## 独立应用的定义热替换

`@canvexa/react-native/interaction` 的 `acknowledgeDefinitionInstallation` 在 UI Runtime 比对 ABI、当前场景基线与候选版本。应用先将通过确认的候选放入非活动槽位，再用原安装清单的回执激活 Core Registry。UI 只发布与请求号及安装序号匹配的已确认场景。

在初始场景点击 **Reject definition ABI**，确认 Registry 仍为 2。点击 **Swap definition**，Registry 变为 3，出端口从 `(200, 139)` 移到 `(252, 139)`，点击世界坐标 `(225, 136)` 可选中外部卡片。再次拒绝错误 ABI 应保留宽卡片，第二次成功切换应恢复初始定义。切到宽卡片后继续验证 **Save & reload** 和一轮注销、重新注册。

双端 Release 模拟器各记录 3 次成功确认和 2 次错误 ABI 拒绝。成功回执与原清单的安装序号、类型、Schema、定义哈希、ABI 及 Registry 版本一致。两次拒绝前后、切回初始定义、重载和重新注册均与对应参考帧逐像素一致。连线区域单独比较，成功切换后 iOS 变化 2,593 像素，Android 变化 1,787 像素。文档在整个过程中保持版本 1。Android Benchmark Release 也复验了同一公共确认入口的拒绝和发布顺序。[热替换结果](../wp/WP16/P0/evidence/definition-hot-swap.json) · [iOS 原始事件](../wp/WP16/P0/evidence/ios-definition-events.jsonl) · [Android 原始事件](../wp/WP16/P0/evidence/android-definition-events.jsonl)

重新注册宽卡片后，两端继续通过拖动、撤销重做、文本提交和 JSON 重载。文档推进到版本 5，Registry 保持版本 7。

外部可执行命中已通过双端模拟器安装、JS 阻塞和故障回退验证。第三方 Native 屏幕编辑已验证区域拒绝、原生焦点、失焦保留、取消和单次事务提交。第三方工具已验证一次 tap 和工具栏共享命令。外部连接器路径和控制点亦通过双端预览及重接验证。双端真机、其他可执行 ABI、复杂工具手势和原位 Native adapter 仍待验收。[UI Worklet 命中程序](runtime-hit.md) · [外部 Native adapter](native-screen-input.md) · [外部 Tool、Command 和输入 Route](tool-command-route.md) · [外部连接器路由](connector-route-extensions.md)

应用也从 React Native 归档导入 Controls、Toolbar 和 Portal。双端 Release 模拟器验证工具栏与浮层共用命令入口、两个定位空间和 JS 阻塞时的世界浮层。[画布控件与浮层](canvas-widgets.md)

Alternate card 通过同一公共 Native Host 打开包含 ScrollView、Slider、TextInput 和 Button 的屏幕面板。双端 Release 模拟器确认实际触摸、结束输入、提交和画布恢复。[原生屏幕控件](native-screen-controls.md)

画布接收 RNGH Manual recognizer 的原始触点，并通过公共触摸会话处理点击、长按、拖动、重接和缩放。[画布触摸会话](canvas-touch.md)

## Stage 3A / 4 统一 SDK 收敛（2026-12-04）

Stage 3A 将 `examples/react-native-consumer` 从早期手工编排的受控帧/手势胶水完全迁移至公开 H3 统一入口（[ADR-08](../adr/ADR-08.md)）：

- **唯一公开入口**：使用 `<CanvasProvider engine={engine}>` + 全功能 `<CanvasView engine={engine} enableInPlaceEditing showSemantics>` + `<Background variant="dots" />`，并通过 `engine.use(exampleCardPlugin)` 安装外部插件，消费全部 9 个 §13.1 Hooks（`useCanvas`、`useCommand`、`useSelection`、`useViewport`、`useHistory`、`useConnectionState`、`useElement`、`useElementProperty`、`useElementConnections`）与 Context 联动 `Controls` / `CanvasToolbar` / `SelectionToolbar` / `CanvasPortal`。
- **零私有导入与代码减重**：移除原有 `consumer-frame.ts` 与 `use-consumer-gestures.ts`，`examples/react-native-consumer/src` 净删减 982 行重复胶水且保持 0 私有路径导入。
- **打包验证**：离线 `.tgz` 独立工程通过 TypeScript 类型检查与双端 `expo export`（iOS 1,500 模块 / Android 1,499 模块 Hermes bundle）及双端 Release 模拟器回归；物理真机独立 Consumer 签名终验延后至 WP17.P0。
