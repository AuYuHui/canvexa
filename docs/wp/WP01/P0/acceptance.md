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

## 尚未关闭的 M0 门槛

| 验证项 | 现有证据 | 准入所需证据 |
|---|---|---|
| 呈现覆盖 | 已选定 `SkiaGraphiteView`，双宿主共用场景和脚本，模拟器静态像素一致 | 双端真机同负载，明确实际 Surface、有效帧、触摸到画面、冷态、内存和质量 |
| Runtime 与安装 | Graphite UI Runtime 成功使用只读 Picture 并录制 | 完整安装/释放、非法捕获和旧 revision/代际拒绝实验 |
| 原位输入与呈现交接 | 真实 RN TextInput 在模拟器中可输入并保存草稿 | 真机实际触摸/取消、IME、原位进入/退出时的呈现信号，以及 ScrollView/Slider/Button 声明模式 |
| 背压、录制与 GPU 恢复 | Graphite 提交上限为 2，单次注入 draw 故障可重挂载 | 队列容量和压力恢复覆盖，begin/finish/submit 故障、资源释放、Surface/GPU 代际及设备故障 |
| 冷态和密集文字 | 两平台本地字体可加载，Dense text 回放可运行 | 固定 B01/B05/B11、首帧和首个交互的真实测量，以及质量对比 |
| WP0 审计 | 已锁版本、构建路径及三方资产，已固定上游审计入口 | 结合选定宿主核对数值、队列、资源预算和 P0 发布清单 |

**M0 真机验收待完成。** 生产宿主已选定为 `SkiaGraphiteView`。采集本页证据时，Android 侧只有模拟器可用，本地缺少可用于 iOS 真机的签名身份。双端真机按 [复现步骤](reproduction.md) 补齐呈现、输入和恢复证据。
