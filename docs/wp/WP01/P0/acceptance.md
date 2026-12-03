# M0 模拟器验收与真机准入

工程基线 `e56b2dd`。本轮证据对应本地提交 `cbcd79e` 中的双宿主实验。场景源码 SHA-256 为 `b877d785a4b07b85def5a184795fd5371db0ea3031e1de317991f94ee6c65228`，相机/回放源码 SHA-256 为 `4f300653f3c110acede023e0991d75e44ff208851342f4a8212488dc662dadd1`。依赖锁、工具与设备档位见 [兼容矩阵](../../../compatibility-matrix.md)。场景及回放输入见 [M0 测试配置](../../../profiles/m0.md)。

## 已验证的模拟器功能

| 用例 | iOS 27.0 · iPhone 18 Pro Max 模拟器 | Android API 36 · ARM64 模拟器 |
|---|---|---|
| Release 原生构建 | PASS | PASS，使用 Clash 的进程级 HTTP 代理拉取 Gradle 依赖 |
| Mixed scene 同姿态 A/B | PASS，场景截图 265×232，差异 0 像素 | PASS，场景截图 647×567，差异 0 像素 |
| 画布手势 | PASS，两个宿主的单指平移和双指缩放都改变场景像素 | PASS，两个宿主的单指平移和双指缩放都改变场景像素 |
| 原位输入 | PASS，GraphiteView 下输入，关闭重开及切到 Canvas 后保留草稿 | PASS，同左 |
| Graphite 绘制故障 | PASS，注入后暂停，重挂载后与初始场景差异 0 像素 | PASS，同左 |
| Dense text 回放和 JS 阻塞 | Canvas 上触发 500 ms 阻塞，回放完成后前后台切换，恢复画面差异 0 像素 | GraphiteView 上执行同一用例，回放完成后恢复画面差异 0 像素 |
| 两个宿主的独立回放 | PASS，GraphiteView 也运行到 Replay complete | PASS，Canvas 也运行到 Replay complete |

`pnpm lint`、`pnpm typecheck`、`pnpm benchmark:bundle` 均通过。

| 原始场景截图 | SHA-256 |
|---|---|
| [iOS Canvas](evidence/ios-canvas-mixed.png) / [iOS GraphiteView](evidence/ios-graphite-mixed.png) | `61249d447cd4542dac442c8f6f00504f0197071a98de401dc756c2b1bec998a3` |
| [Android Canvas](evidence/android-canvas-mixed.png) / [Android GraphiteView](evidence/android-graphite-mixed.png) | `c076a0f05455c0ad53c2d657784be284ef4fafa06a5a3f68cd9cc9d5afb33284` |

Android 实验 APK SHA-256 为 `ed317806b96604ebef7c2ff109bee259ca2432288bb2bda68518142fdce18324`。一次 Graphite Dense text 模拟器回放记录到 1195 次提交、4 次队列限流和最高 2 个待呈现录制。这些是 producer 诊断计数。真机显示帧率和输入延迟由平台呈现信号独立测量。

iPhone 后续结果与双端信号边界已记录在 [MeasurementCoverage](measurement-coverage.md)。

## Android Graphite 分阶段恢复验证

Android API 36 ARM64 模拟器使用基于 `95c5269` 的 Release 候选，APK SHA-256 为 `c243a4456472e289e66abd7d300b03d5f2728b814ce468dd49e8f22864911dfc`。每次让 Mixed scene 静止，注入一个异常，确认 Worklet 停止生产，随后用 **Remount** 从原场景重建宿主。

| 检查点 | 注入时的状态 | 日志中的 Surface 代际 | 重挂画布与初始 RGB 差异 |
|---|---|---|---:|
| beginRecording | 原生 begin 已完成，录制仍打开 | 0 → 1 | 0 像素 |
| draw | 录制打开，并已向 recording 执行 clear | 1 → 2 | 0 像素 |
| finishRecording | 已得到 recording，尚未 submit；释放录制的 JS 引用后隔离宿主 | 2 → 3 | 0 像素 |
| submit | 调用已返回，应用在确认结果前抛异常；隔离宿主并保留一个本地引用，应用未重试 submit | 3 → 4 | 0 像素 |

独立捕获的 5 张 996 × 872 画布 PNG 字节一致。截图 SHA-256 为 `e480a7de0834ca04be268d1f8344a244ccd8ae8aacc50c4dad1d801efc5a35d2`。事件日志 SHA-256 为 `2d227d7d15032247e3c38060b8964c4f9c308a50bb47ca94f4cfce3efc3a12cd`。[场景截图](evidence/android-recording-recovery.png) · [四组故障和重挂载事件](evidence/android-recording-recovery.jsonl)

这组样本覆盖 UI Worklet 在四个调用边界抛异常后的恢复。真实原生调用失败、Surface／GPU 代际与资源释放的交错仍待真机证据。

Android API 35 真机的同一 **Mixed scene** 对四个边界各执行一次注入与重挂，记录代际连续从 0 至 4。四张恢复画布与 992 × 868 真机基线均为 0 RGB 像素差。覆盖诊断注入后的显式恢复。[Android 真机恢复记录](evidence/android-device-recording-recovery.json)

## 尚未关闭的 M0 门槛

| 验证项 | 现有证据 | 准入所需证据 |
|---|---|---|
| 呈现覆盖 | 已选定 `SkiaGraphiteView`。iPhone 的 B01 双宿主各有五次 drawable 实际呈现样本。Android 的 B01 双宿主各有一次窗口到显示帧时间线，初始画布逐像素一致。[B01 真机对照](../../../profiles/b01.md#android-真机窗口对照) | Android 完整重复、两平台内容序号和有效帧关联、触摸到画面、冷态、内存和质量 |
| Runtime 与安装 | Graphite UI Runtime 成功使用只读 Picture 并录制 | 完整安装/释放、非法捕获和旧 revision/代际拒绝实验 |
| 原位输入与呈现交接 | 原 M1 已有 iPhone 真机 drawable 呈现和 Android 真机软键盘窗口读回。B05 固定负载通过双端 Release 模拟器的竞争点按、单宿主、取消、一次提交和窗口读回退出。[B05](../../../profiles/b05.md) · [M1 真机交接](measurement-coverage.md#真机原位交接信号) | B05 真机触摸、取消、IME、逐帧覆盖、旧代际回调，以及 ScrollView/Slider/Button 声明模式 |
| 背压、录制与 GPU 恢复 | Graphite 提交上限为 2。Android 模拟器和真机四个调用边界注入均可重挂载 | 双端真机覆盖队列容量、压力恢复、原生调用失败、资源释放、Surface/GPU 代际及设备故障 |
| 冷态和密集文字 | B01、B05、B11 的固定双端 Release 场景。B10 的 Android Release 模拟器已记录三种冷态各 5 次正常画面与点选反馈，Android 真机与 iOS Release 模拟器分别完成 1 次升级与新装观察。[B10](../../../profiles/b10.md) | 各档真机冷态样本、首次效果和呈现间隔分布 |
| WP0 审计 | 已归档 5 个上游固定提交、56 个文件和本地 Skia patch 比对。已记录设备、固定负载和现有资源限额。[上游审计](../../WP00/P0/acceptance.md) · [发布配置](../../WP00/P0/release-profile.md) | 签收设备边界、执行真机资源与冷态验收、确认最终分发的原生通知文件 |

**M0 真机验收待完成。** 生产宿主已选定为 `SkiaGraphiteView`。当前已有 B01 双端真机双宿主对照、Android 真实软键盘提交和四阶段诊断恢复，以及 iPhone 按实际呈现退出编辑。剩余门槛见上表。[复现步骤](reproduction.md)

2026-12-03 架构强化复测新增双端 B02/B06 观测、B05 交接与 B10 进程冷启结果。Android 长稳因资源增长与场景未就绪失败，B07 的全量恢复仍高于 1 秒，M0 保持 BLOCKED。[当前验收记录](../../../releases/architecture-hardening.md)

H1–H2 最新 `a2530e4` 在 Android 验证 B02 完整首帧与同进程二十轮。B07 的独立和混合全量提交诊断样本均低于 1 秒，独立样本匹配目标版本的窗口读回。Android 混合长稳因最终 PSS 净增超标为 FAIL，iOS 同候选实机运行保持 BLOCKED。M0 保持 BLOCKED。[H1 资源与长稳](../../WP11/P0/h1-acceptance.md) · [H2 B07 分段](../../WP11/P0/h2-transfer-profile.md)
