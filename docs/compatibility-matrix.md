# 构建与设备兼容矩阵

工程基线为 `e56b2dd`。依赖补丁版本由根目录 `pnpm-workspace.yaml` 和 `pnpm-lock.yaml` 固定。工程基线的锁文件 SHA-256 为 `79d822c853150dab76b2da83716839e1323298e48d8d6506406eb18143d23545`。

| 范围 | M0 构建基线 |
|---|---|
| 工程 | Node 22.22.1、pnpm 12.21.0、TypeScript 6.0.3、Oxlint 1.96.0 |
| 应用 | Expo 58.1.0、React Native 0.88.1、React 19.3.0、Hermes |
| 渲染 | `react-native-skia` 3.13.1，Graphite，经 Metal 或 Vulkan |
| 交互 | Reanimated 4.7.1、Worklets 0.13.0、Gesture Handler 3.3.0 |
| iOS | Xcode 27.1、CocoaPods 1.17.0，应用 deployment target 16.4 |
| Android | JDK 17、Gradle 9.4.1、AGP 9.2.1、NDK 27.1.12297006、CMake 3.22.1 |
| Android 合并 manifest | minSdk 26、targetSdk 36，要求 Vulkan 1.1。构建使用 compileSdk 37。 |

| 环境 | 已验证范围 | 待验证 |
|---|---|---|
| iPhone 18 Pro Max 模拟器 · iOS 27.0 | 工程基线 Release 首帧 | M0 真机呈现、输入、GPU 和资源 |
| SDK 58 ARM64 模拟器 · Android API 36 | 工程基线 Release 首帧，模拟器声明 Vulkan 1.3 | M0 真机呈现、输入、GPU 和资源 |
| iOS 支持域 | Metal，目标从 iOS 16.4 起 | 支持边界、60 Hz、120 Hz 真机档位 |
| Android 支持域 | Vulkan 1.1 或以上，APK manifest 声明 API 26 起 | 支持边界、60 Hz、90/120 Hz、驱动及不同 GPU |

构建过程及 Android 按进程传入 HTTP 代理的方法见 [M0 复现步骤](wp/WP01/P0/reproduction.md)。当前设备验证见 [M0 验收记录](wp/WP01/P0/acceptance.md)。
