# 构建与设备兼容矩阵

当前基线为 Stage 1–4 与 H1–H2 补丁审计及真机长稳收敛（2026-12-04；M0 初始工程基线为 `e56b2dd`）。依赖版本与补丁由根目录 `pnpm-workspace.yaml` 和 `pnpm-lock.yaml` 固定，当前锁文件 SHA-256 为 `9c54ce929ea854f7fef9828629b538f817a90defa6dabc7d0fee75fcf80c5b65`。

| 范围 | 锁定构建基线 |
|---|---|
| 工程 | Node 22.22.1、pnpm 12.21.0、TypeScript 6.0.3、Oxlint 1.96.0、Vitest 5.1.2 |
| 应用 | Expo 58.1.0、React Native 0.88.1、React 19.3.0、Hermes |
| 渲染 | `react-native-skia` 3.13.1（Graphite，经 Metal 或 Vulkan，唯一本地补丁 `patches/react-native-skia@3.13.1.patch`，SHA-256 `756f6e31...`） |
| 交互 | Reanimated 4.8.0、Worklets 0.14.1（官方无补丁，含上游 PR `#10854`）、Gesture Handler 3.3.0 |
| Core 与可选媒体 | `@canvexa/core` 运行时依赖 `saxes` 6.0.0（无本地补丁）与 `svgpath` 2.6.0；`@canvexa/react-native/video` 与 `/audio` 可选 peer 依赖 `expo-video` ^58.0.14、`expo-audio` ^58.0.12 |
| iOS | Xcode 27.1、CocoaPods 1.17.0，应用 deployment target 16.4 |
| Android | JDK 17、Gradle 9.4.1、AGP 9.2.1、NDK 27.1.12297006、CMake 3.22.1 |
| Android 合并 manifest | minSdk 26、targetSdk 36，要求 Vulkan 1.1。构建使用 compileSdk 37。 |

| 环境 | 已验证范围（2026-12-04） | 待验证（真机专属门槛） |
|---|---|---|
| iPhone 18 Pro Max 模拟器 · iOS 27.0 | Stage 1–4 全量 P0/P1 Release 模拟器回归、四阶段 Graphite 恢复、20 轮总账零泄漏探针、P1 遮罩/组隔离/PNG `568×440`、`±1,000,000` Floating Origin、独立 Consumer `.tgz` Expo 打包 | 真机呈现因果延迟、物理 IME / Apple Pencil / VoiceOver、30 min `phys_footprint` 长稳、B10 5× 硬件冷启 |
| SDK 58 ARM64 模拟器 · Android API 36 | Stage 1–4 全量 P0/P1 Release 模拟器回归（模拟器声明 Vulkan 1.3）、四阶段 Graphite 恢复、20 轮总账零泄漏探针、P1 遮罩/组隔离/PNG `568×440`、`±1,000,000` Floating Origin、独立 Consumer `.tgz` Expo 打包 | 真机 FrameTimeline 因果呈现、修复后 30 min E12 PSS / `heapprofd` 重测（关闭历史 `FAIL`）、物理 IME / TalkBack、B10 5× 硬件冷启 |
| iOS 支持域 | Metal，目标从 iOS 16.4 起；2026-12-04 已在 iPhone 18 Pro（iOS 27.2.1）真机实测通过 M1 Drawable、B01/B02（5× `p95 = 8.340–8.341 ms`）/B06（p1/p2 `p95 = 8.340–8.341 ms`）、B05 9 事件交接（`0.1458 dp`）、B10 5× 冷启（`488–511 ms` / 首次效果 `78–93 ms`）及独立 `.tgz` Consumer | 支持边界机型、60 Hz 档位、物理 IME/VoiceOver 与 30 min `phys_footprint` 长稳 |
| Android 支持域 | Vulkan 1.1 或以上（API 26 起）；2026-12-04 已在 Redmi `23049RAD8C`（Android 15 / API 35 / Adreno 725 / 120 Hz）真机通过 A/B/C/D 补丁隔离、B02/B03 20 轮、B11 10× 零增长、B07 全量恢复 `333.43 ms`、B02/B06 SurfaceFlinger FrameTimeline、**Candidate C 零主动 GC 30 min E12 混合长稳 `PASS`（暖态 PSS `+15,188 KiB ≤ 32,768 KiB`）**与四阶段恢复 | 支持边界机型、独立 Consumer 真机 USB 安装确认（`INSTALL_FAILED_USER_RESTRICTED`）、profileable `heapprofd` 栈归属、真实驱动 `gpu.lost` 与物理 IME/TalkBack |

构建过程及 Android 按进程传入 HTTP 代理的方法见 [M0 复现步骤](wp/WP01/P0/reproduction.md)。当前设备与真机验证见 [M0 验收记录](wp/WP01/P0/acceptance.md) 与 [架构收敛与生产强化](releases/architecture-hardening.md)。
