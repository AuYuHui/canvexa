# WP1 MeasurementCoverage

状态 **BLOCKED**。本记录纳入已有 iPhone 探针结果、Android 验证边界及锁定源代码核对。当前对照 `react-native-skia@3.13.1`；包含 iOS 诊断埋点的锁文件 SHA-256 为 `9baaf7a782382fb8ccf0e382463d5f533bd823f229b945a53732644089ceebe4`。

| 环境与 Surface | 已获得的信号 | 时钟、关联和盲区 | 下一份 Gate 证据 |
|---|---|---|---|
| iPhone 18 Pro／iOS 27.2.1，GraphiteView 的 CAMetalLayer | 临时 Release 探针记录有效 `MTLDrawable.presentedTime` 与 `UITouch.timestamp`；另有设备级显示采样及 Worklet 提交诊断 | 两端使用系统时间戳。拖拽起点定义为首次位移 ≥ 4 pt，取之后首个实际呈现 drawable。缺输入 sequence 到内容版本映射、量化误差和重复 slot 分类；Skia 层采样不含 RN 文本覆盖层 | 同负载双宿主对比；按内容关联输入与显示；含 JS stall、冷态及交接覆盖。已有结果见 [M1 真机记录](../../../profiles/m1.md#逐帧呈现和触摸延迟) |
| Android GraphiteView／Canvas 配置 TextureView | API 36 Release 模拟器覆盖初始像素、回放、Graphite 队列及应用窗口 FrameTimeline。API 35 真机已安装并读回 GraphiteView 的初始及编辑后窗口内容 | `pendingFrames` 和回放回调属于诊断。仍缺连续画布内容与呈现、触摸序号的关联及采样误差 | 补齐同负载真机对照、内容归属和可校准的观测。[WP01 验收](acceptance.md) |
| 双端 Native TextInput 与主画布交接 | iPhone 签名 Release 以目标 drawable 实际呈现信号退出诊断编辑器。Android API 35 真机以系统键盘提交，读回对应 TextureView 和窗口版本后退出 | iPhone 诊断使用预置文本和程序触发失焦。Android 采样覆盖应用窗口缓冲 | iPhone 真实 IME、双端逐帧覆盖、第二指与旧代际回调，以及 Android 内容与实际呈现的关联。正式原位能力保持 BLOCKED |

2026-12-03，在设备端解锁并确认后，经 ADB 将 Release APK 安装到 Android 实体设备 `23049RAD8C`（Android 15，API 35，Adreno 725，SurfaceFlinger GLES 驱动 `V@0615.95`）。系统报告启动成功，`MainActivity` 进入前台。已完成窗口读回和软键盘提交样本。[Android 真机样本](evidence/android-device-editor-window.json)

## 锁定 Graphite 路径核对

- `src/skia/types/Graphite.ts` 和 `cpp/api/JsiSkGraphiteContext.h` 暴露尺寸、`pendingFrames`、录制和 `submit`。JSI 的 `submit` 返回 void，未返回 `RNSkGraphiteTarget::submit` 的是否入队结果。
- `cpp/rnskia/RNSkGraphiteTarget.h` 将因旧 GPU 代际丢弃的 recording 计入 done；`RNSkView.h` 也会将旧窗口尺寸的 recording 计入 done。队列清空只满足节流观测，缺少场景版本和物理呈现时间。
- `cpp/rnskia/RNSkView.h` 的原生 `onFramePresented` 用窗口呈现计数驱动，回调没有 recording 身份。在 Android，`SkiaView.java` 将回调交给帧率投票。它可用于选择原生观测点；原位释放仍需关联真实呈现、目标场景及 Surface/GPU 代际并经真机验证。

## Android 应用窗口覆盖校准

在 Android API 36 ARM64 模拟器，使用同一 Release APK 和 Mixed scene 的 25 s 回放，分别采集开头 6.5 s 的 `android.surfaceflinger.frametimeline`。Perfetto Trace Processor 为 v59.1-1e9c61e98。两次样本均有应用 **MainActivity** 窗口层，且没有检测到缓冲覆盖、overrun 或数据源丢失指标。这里只检查信号覆盖和可关联性。

| 宿主 | 应用窗口记录 | 可关联到 display frame token 的记录 | 证据 |
|---|---:|---:|---|
| GraphiteView | 317 | 317 | [FrameTimeline 窗口数据](evidence/android-graphite-window-frames.csv) · SHA-256 `6bb0c0d5fc5b74a5c81202385eeb691870c22af5a1f83872954c4248ddea3da8` |
| Canvas | 315 | 315 | [FrameTimeline 窗口数据](evidence/android-canvas-window-frames.csv) · SHA-256 `af90ff287403304752e82308be506b1b334a184c8576226483b280a97d25c749` |

两个宿主都只有 MainActivity 窗口层能归属于该 App，内部 TextureView 的画布内容无独立标识。关联字段是 SurfaceFlinger 的 `display_frame_token`，与画布的 `sceneRevision`、原位编辑的 `routeEpoch` 及某次触摸尚无对应。此证据可校准 Android 窗口观察路径，正式准入仍需要内容版本关联、真机覆盖和测量误差。 [Perfetto FrameTimeline](https://perfetto.dev/docs/data-sources/frametimeline)

## Android 场景版本读回

M1 SDK 的 **Sample window scene** 在单次 Graphite 录制上绘制诊断标记。标记包含采样请求号、`documentGeneration` 和 `sceneRevision`。Expo 模块首先从对应的 TextureView 读取 128 × 128 的采样图，然后使用 PixelCopy 从 App 窗口同一区域读取。只有两处样本均包含同一请求和场景版本才报告通过；结束后重新绘制并移除标记。此路径只在显式诊断请求期间运行。[TextureView 像素读回](https://developer.android.com/reference/android/view/TextureView#getBitmap(android.graphics.Bitmap)) · [Android PixelCopy](https://developer.android.com/reference/android/view/PixelCopy)

Android API 36 ARM64 模拟器、GraphiteView、Release APK SHA-256 `a4cb6d7d1cd5c038f1a0284c12607a9cd23e01db49fade61ad14d929528de1bd`。进入 M1 SDK 后采样两次；编辑标签并提交，采样两次；JSON 保存重载后再采样两次。六次均在第二轮采样读到匹配的 TextureView 和窗口内容。

| 场景 | 文档代际 : Scene 版本 | 文档版本 | 双处匹配 |
|---|---|---:|---:|
| 初始 | 2:1 | 1 | 2/2 |
| 文本提交后 | 2:2 | 2 | 2/2 |
| JSON 重载后 | 3:1 | 2 | 2/2 |

| 采样诊断 | 最小 | 中位 | 最大 |
|---|---:|---:|---:|
| 成功一轮的 TextureView 同步读回 | 1.48 ms | 2.43 ms | 4.63 ms |
| 成功一轮的窗口 PixelCopy 请求至回调 | 1.38 ms | 1.54 ms | 1.97 ms |
| 从请求发出到窗口标记验证成功 | 54.26 ms | 66.69 ms | 67.93 ms |

请求计时包含录制、缓冲等待、重试间隔及回读。当前测量的最深观察点是 App 已排队的窗口缓冲，物理显示、触摸到反馈和原位编辑覆盖交接仍按各自的验收口径采集。探针待补真实设备、Surface/GPU 代际、routeEpoch 和内容到显示帧的对应。同步读回会占用主线程，作为诊断使用。

[双处读回原始样本](evidence/android-window-scene-probe.jsonl) SHA-256 `c2f7601658b421a98b8ae81202a507febd4e5a1343aa78f8d3e9b514d6e3fa00`。早期只读 TextureView 的候选 APK SHA-256 为 `0b0de3735e0b844e08b327ebf9807076bfcd7c09bded37b106bfcc514e250204`；对应 [独立纹理样本](evidence/android-texture-scene-probe.jsonl) SHA-256 `d84ae3d449919bcfe867756bb814c460548fba954fd527379026ac490d27b5a2`。

## 双端模拟器原位退出

iOS 的 Expo 探针用 `UIWindow.drawHierarchy` 将画布区域采样为 128 × 128 像素，`afterScreenUpdates` 设为 `false`，只接受完整快照中的匹配标记。标记来自 Graphite 录制，包含采样请求号、文档代际及场景版本。Android 仍要求 TextureView 和 PixelCopy 两处匹配。场景验证成功后，当前编辑路由也必须匹配才移除覆盖层。采样未确认时保留覆盖，允许重试。双端原位提交均通过这一窗口检查后退出。 [Apple UIKit 快照](https://developer.apple.com/documentation/uikit/uiview/drawhierarchy(in:afterscreenupdates:))

| Release 环境 | 初始场景 | Done 后自动读回 | JSON 重载后 |
|---|---|---|---|
| iPhone 18 Pro Max，iOS 27.0 模拟器 | `2:1` | 日志确认 `2:2` 和 `routeEpoch=1`，界面显示 Revision 2 和新标签，编辑器退出 | `3:1`，取消、Undo、Redo 回归后文档保持 Revision 4 |
| Android API 36 ARM64 模拟器 | `2:1` | 日志确认 `2:2` 和 `routeEpoch=1`，界面显示 Revision 2 和新标签，编辑器退出 | `3:1`，文档保持 Revision 2 |

iOS 内嵌 JS 的 SHA-256 为 `baa4a18acdf752ca235460bd71ee756a2fcdd0c7d4c78eca5ac15283b99eba7c`，原生可执行文件为 `36857deecf2920f012ee8b835b2b5043a136ed8c00f20b3d2e1c05b93655e538`。Done 后匹配样本的请求用时 130.88 ms，窗口快照用时 16.98 ms。 [iOS 原始样本](evidence/ios-editor-window-handoff.jsonl)

Android APK 的 SHA-256 为 `8ed08bcfedd65dc2fc53956cd23f8f3982be1aa3d3217eaccee2a3809b391c1b`。Done 后匹配样本的请求用时 98.05 ms，窗口 PixelCopy 用时 1.72 ms。请求计时包含录制、等待及重试。窗口读回是 Benchmark 诊断证据，iOS 同步快照会占用主线程。

接入 iPhone 的 Metal 退出门槛后，Android API 36 ARM64 的新 Release APK 复验了同一窗口路径。用测试 IME 写入标签并提交后，TextureView 和窗口均在首次尝试读回 `2:2`，请求用时 160.81 ms。界面显示新标签与 Revision 2，编辑器已移除。APK SHA-256 为 `24685fae7eeb7ecf7f38550af86750b97ebafa89f9013ecaec3922d3157ef32f`。 [Android 回归样本](evidence/android-editor-window-regression.jsonl)

## 真机原位交接信号

iOS 方面已按安装包字节核对 Graphite 主路径。npm 包的 `RNSkWindowSurface.cpp`、`RNDawnContext.h`、`RNDawnUtils.h`、`SkiaView.mm` 和 `binaries.json` 与 `v3.13.1` 标签 `13bdf30cb2600d750340c2b6f39d45911377e6e7` 一致。二进制清单固定 Dawn 为 `1716e88cc9e58398fab5d4473f7f2e858667b677`。Skia 在 `presentRecordings` 获取窗口纹理、回放录制，再提交呈现。Dawn 获取窗口纹理时向 `CAMetalLayer.nextDrawable` 取 drawable，并包装它的 Metal 纹理；进入后台后的补丁允许跳过 drawable 呈现。 [Skia V3.13.1 源码](https://github.com/wcandillon/react-native-skia/blob/13bdf30cb2600d750340c2b6f39d45911377e6e7/packages/skia/cpp/rnskia/RNSkWindowSurface.cpp) · [Dawn Metal SwapChain 源码](https://dawn.googlesource.com/dawn/+/1716e88cc9e58398fab5d4473f7f2e858667b677/src/dawn/native/metal/SwapChainMTL.mm) · [Dawn 后台呈现补丁](https://github.com/wcandillon/react-native-skia/blob/13bdf30cb2600d750340c2b6f39d45911377e6e7/packages/skia/scripts/dawn-patches/metal-suspend-submissions-in-background.patch)

### Metal 换链纹理与 drawable 探针

Benchmark 的 iOS 探针为同一次 `nextDrawable` 建立记录。Graphite 在 Dawn 队列提交录制后，从当次换链纹理复制左上角标记区域。GPU 映射成功后核对请求号和场景版本。设备目标给对应 drawable 注册呈现回调，记录 Metal 的 `drawableID` 与 `presentedTime`。跨 Surface 配置或 GPU 更替时清除旧记录，单次请求最多采样 6 帧。呈现时间有效且不早于获取时刻时才报告已呈现。 [Apple Metal 呈现时钟](https://developer.apple.com/documentation/metal/mtldrawable/presentedtime)

iPhone 18 Pro Max 模拟器、iOS 27.0 Release 读回了初始 `2:1`、文字提交后 `2:2`、JSON 重载后 `3:1`。三个样本的 drawable 获取至映射完成耗时为 1.50–1.89 ms，Surface 和 GPU 代际均为 1。模拟器 SDK 省略呈现回调，日志将三次标为 `drawable-scene-unconfirmed`。模拟器记录的 drawable 编号是探针序号。该构建的内嵌 JS SHA-256 为 `b022669bf8e5cc1ae61918b610b1dc60abfb4c470d456004e925d35f92d1166c`。 [模拟器原始样本](evidence/ios-simulator-drawable.jsonl)

启动参数 `--canvexa-probe-drawable` 也已在最新 Release 模拟器验证，会直接打开 SDK 场景并记录初始 `2:1` 的读回，内嵌 JS SHA-256 为 `44965bd396d512a2b069391e75887c650f8c4b32eedce1d4c1f2b3c5c3fa2a43`。最新 Android Release 模拟器复验初始及提交后的窗口读回，APK SHA-256 为 `ea7441d5ac87605c4904397fea0f6893d0bfde6c78b08d5b25900a82af1382d5`。

iPhone 18 Pro／iOS 27.2.1 已通过配对网络安装并启动签名 Release。首次诊断在窗口进入前台前返回 `window-inactive`。启动采样现等待前台窗口，等待上限为 2,500 ms。图层接受请求后，标记和呈现采样有独立的 750 ms 上限。修改后首次真机样本读回场景 `2:1`，GPU 与 Surface 代际均为 1，纹理读回耗时 1.95 ms，Metal 回调给出的 `presentedTime` 为 0。遇到该回调结果时，诊断最多重采同一场景两次。

最新签名 Release 两次启动均报告 `drawable-scene-presented`。初始场景 `2:1` 的标记与各自的请求 1 匹配，获取至实际呈现分别为 24.95 和 23.34 ms，纹理读回分别为 1.31 和 1.41 ms。GPU 与 Surface 代际均为 1，两次成功样本均无需重采。原生可执行文件 SHA-256 为 `ad6e87cac326c08d0a19625b26b83df131b82b2da0a8d2d95d58979b9961a586`，内嵌 JS 为 `c7f6cb5eada00d2d51ea759738c4be2e7477ce16e2250cdf7ca41141149d1297`。 [iPhone 原始样本](evidence/ios-device-drawable.jsonl)

旧代际失效及 RN 编辑覆盖的连续性仍需真机证据。**Sample Metal drawable** 可独立触发诊断。

### iPhone 原位文本退出

iPhone 的 M1 候选原位退出在提交后保留不透明 TextInput，禁用该覆盖层的输入和无障碍资格，同时为目标场景申请 drawable 读回。探针仅接受同一请求号、文档代际和场景版本的标记。Metal 回调需返回有效的呈现时刻，原生采样检查仍在前台并处于有效的 Surface／GPU 配置。RN 层再核对活动状态、当前编辑路由和目标场景版本，随后移除编辑覆盖层。失败时保留覆盖及重试入口。iOS 模拟器沿用窗口读回，因为其 Metal SDK 缺少呈现回调。

iPhone 18 Pro／iOS 27.2.1 的签名 Release 两次启动诊断均记录了 `editor-focused` → `drawable-scene-presented` → `editor-overlay-removed`。两次均为路由 1、场景 `2:2`、Surface／GPU 代际 1，且无需重采。drawable 获取至呈现分别为 24.90 和 23.16 ms，等待整个探针请求分别为 59.18 和 77.56 ms。最后一条事件来自 React 移除 TextInput 后的 effect。 [iPhone 原始样本](evidence/ios-device-editor-handoff.jsonl) · [复现步骤](reproduction.md#操作)

诊断使用预置文本、实际 RN 焦点和程序触发的 blur。触摸和键盘自动化受 Mac 的 `DevToolsSecurity` 设置阻挡。真实 IME 输入、退出期间逐帧覆盖连续性和前后台切换中的旧代际回调仍待验证。原生可执行文件 SHA-256 为 `7725cc91f447601bb664e86a0fb0f0959a3b0a377f931042f62b177989f677c8`，内嵌 JS 为 `6d583d0b6aef0ad6152654448c41b2ce8d474c383bc8ffa196d2d039985a593a`。

包含画布文本选区的签名 Release 曾在锁屏状态完成安装，后续解锁后重跑退出诊断，重新观察到实际呈现后移除覆盖层。该构建的原生可执行文件 SHA-256 为 `24fd01c9ff8d040e4782d279683bf3f77dab43832c65eb1ca3f2a28645729a5a`，内嵌 JS 为 `4f77163c735fb44818561ed253d3215f0b522b16a89a5499629dfec35ad423be`。

包含 P1 键盘改动的签名 Release 在 iPhone 18 Pro／iOS 27.2.1 重跑初始场景和原位退出诊断。初始 `2:1` 与提交后 `2:2` 分别在获取 drawable 后 24.83 ms 和 24.91 ms 实际呈现。两次 Surface／GPU 代际均为 1。原位退出再次记录路由 1 的焦点、呈现、覆盖层移除，三个事件顺序一致。范围覆盖当前构建的实际呈现与诊断编辑退出，真实 IME 和逐帧覆盖仍待验收。[当前 iPhone Release 样本与构建哈希](evidence/ios-device-current-release-presentation.json)

Android 的 TextureView 更新回调可以作为同一窗口内图层消费的观察点。需要加上所消费的内容版本、保留不透明覆盖期间的窗口提交，以及退出后触摸目标的真实证据。窗口 FrameTimeline 用于独立核对显示链路。若无法确认匹配内容，应保留覆盖并转入可恢复状态。 [Android TextureView 更新回调](https://developer.android.com/reference/android/view/TextureView.SurfaceTextureListener.html#onSurfaceTextureUpdated(android.graphics.SurfaceTexture)) · [Perfetto FrameTimeline](https://perfetto.dev/docs/data-sources/frametimeline)

### Android 真机软键盘提交与窗口读回

在 `23049RAD8C` 的 M1 SDK 打开 Source card 编辑器，系统输入法显示后，用其软键盘的返回键提交 `Source card Android Device`。标记在 TextureView 和窗口分别匹配后，编辑器退出，文档由 Revision 1 变为 Revision 2。保存重载保持 Revision 2。初始、提交和重载对应 `2:1`、`2:2`、`3:1`，三次均在第二次尝试读到窗口内容，提交捕获关联路由 1，用时 69.31 ms。采样覆盖目标场景的应用窗口缓冲。物理呈现、覆盖连续性和触摸到反馈的量化仍按各自验收用例验证。[Android 真机证据](evidence/android-device-editor-window.json)

### B05 固定负载复验

在 1,000 元素和 20 张混合卡片的负载中，Android 与 iOS Release 模拟器均记录到 `editor-retiring`、同路由的 `window-scene-observed` 与 `editor-unmounted`。两端竞争点按都保留原草稿、原焦点和一个原位输入框。像素对齐后，原生布局回调对请求矩形的最大偏差分别为 0.181 和 0.150 dp。iPhone 真机已安装对齐后的签名 Release，锁屏使 B05 的 Metal 与输入证据待采。[B05 日志和截图](evidence/b05-release-handoff.json)
