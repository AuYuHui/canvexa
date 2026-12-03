# M0 复现步骤

从仓库根目录安装并检查。

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm benchmark:bundle
```

iOS Release 模拟器构建可从 `apps/benchmark` 执行以下命令。真机需要可用的本地签名配置。

```sh
pnpm run build-sdk
pnpm exec expo run:ios --configuration Release --device --no-bundler
```

从已生成的 `apps/benchmark/ios` 工程使用 Xcode 27.1 构建本机 ARM64 模拟器时，按选定的模拟器替换 `-destination` 值。

```sh
pod install --no-repo-update
xcodebuild -workspace CanvexaBenchmark.xcworkspace -scheme CanvexaBenchmark \
  -configuration Release -destination 'platform=iOS Simulator,name=iPhone 18 Pro Max,OS=27.0' \
  ONLY_ACTIVE_ARCH=YES CODE_SIGNING_ALLOWED=NO build
```

Android Release APK 可在生成原生工程后构建。下面以 ARM64 为运行目标。

```sh
# 从 apps/benchmark 执行
pnpm run build-sdk
pnpm exec expo prebuild --platform android --no-install
cd android
./gradlew app:assembleRelease -PreactNativeArchitectures=arm64-v8a
```

Gradle 下载遇到网络问题时，可只对这次命令传入本机 HTTP 代理。

```sh
CANVEXA_PROXY_HOST=127.0.0.1
CANVEXA_PROXY_PORT=7897
JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:+${JAVA_TOOL_OPTIONS} }-Dhttps.proxyHost=${CANVEXA_PROXY_HOST} -Dhttps.proxyPort=${CANVEXA_PROXY_PORT} -Dhttp.proxyHost=${CANVEXA_PROXY_HOST} -Dhttp.proxyPort=${CANVEXA_PROXY_PORT} -Dhttp.nonProxyHosts=localhost|127.*" \
  ./gradlew app:assembleRelease -PreactNativeArchitectures=arm64-v8a
```

APK 位于 `apps/benchmark/android/app/build/outputs/apk/release/app-release.apk`。

## 操作

1. 冷启动应默认打开 Mixed scene 和 GraphiteView。切换到 Canvas，确认相同初始姿态显示相同布局。两个宿主都应支持拖拽平移和双指缩放。
2. 切换 Dense text，确认中英文标签和连接线。分别点 Run 25 s，等状态显示 Replay complete。5 s 后开始采样，Graphite 统计随 `[Canvexa M0]` 日志输出。在回放中点 Stall JS 500 ms 可触发一次有界阻塞。
3. 点 Edit in place，然后点场景内的 TextInput。输入测试文本后关闭并再次打开，确认草稿和焦点路径。切换宿主重新做一遍。
4. 在 GraphiteView 的静止 Mixed scene 分别点 **Fail begin**、**Fail next draw**、**Fail finish**、**Fail submit**。每次确认面板报告对应阶段后点 **Remount**，核对新画面及日志代际。另测前后台切换，记录是否重建、异常或掉草稿。
5. 真机回放按 [M0 配置](../../../profiles/m0.md) 归档设备、trace、可见响应和原生观察结果。
6. 进入 **M1 SDK**，点 **Sample window scene**，确认 `Window scene 2:1 sampled`。轻点 Source card，追加测试文本后点键盘 **Done**，确认 `Window scene 2:2 sampled`、新标签和 Revision 2。点 **Save & reload** 后再次采样，确认 `Window scene 3:1 sampled`。本用例验证模拟器的窗口内容和编辑器退出。 [双端读回记录](measurement-coverage.md#双端模拟器原位退出)
7. 重新进入 **M1 SDK**，连点三次 **Route**，观察直线依次变为曲线、折线和圆角折线。拖动 Source card，核对连线仍锚定两端。点 **Undo** 后保存重载，圆角折线应恢复到拖拽前的形状。 [双端连线路由回归](../../../profiles/m1.md#连线路由回归)
8. 在 iOS **M1 SDK** 点 **Sample Metal drawable**。模拟器验证标记读回，设备目标还会记录实际呈现时间。装好签名 Release 后，运行 `xcrun devicectl --timeout 20 device process launch --terminate-existing --console --device <UDID> dev.canvexa.benchmark -- --canvexa-probe-drawable` 启动一次自动采样。等待 `[Canvexa drawable probe]`，真机成功记录的事件为 `drawable-scene-presented`。控制台会在应用存活时保持连接。 [Metal 探针覆盖](measurement-coverage.md#metal-换链纹理与-drawable-探针)
9. 重新进入 **M1 SDK**，点连线中部的 **Depends on**，确认连线和标签框高亮、文档仍为 Revision 1。点空白清除高亮后拖动 Source card，核对标签位置随连线移动。撤销拖拽，再次点选标签并保存重载，确认原位置和箭头恢复且高亮已清除。 [标签、箭头与点选回归](../../../profiles/m1.md#标签箭头与点选回归)
10. 点选 **Depends on** 后，拖动 Target card 入端手柄至 Alternate card 入端。相容时预览为绿色，松手提交一次。撤销后将同一手柄拖至 Source card 的输出端，确认预览为红色且松手恢复原连线。源端可同样拖至 Alternate card 的输出端。 [拖拽重接回归](../../../profiles/m1.md#拖拽重接回归)
11. 在 iPhone 真机安装签名 Release 后，以 `--canvexa-probe-editor-handoff` 替换第 8 步的启动参数。诊断在前台打开 Source card 的 TextInput，使用预置文本，在收到实际焦点后调用 blur。对照顺序为 `editor-focused`、`drawable-scene-presented` 及 `editor-overlay-removed`。呈现样本须关联同一 `routeEpoch`、场景 `2:2`、当前 Surface／GPU 代际和有效 Metal 呈现时刻，且 `editorRetired` 为 `true`。单独用键盘 **Done** 验收真实输入与交接期间的覆盖连续性。
