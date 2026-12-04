# Compatibility Matrix

## Verified Toolchain & Dependency Baseline

| Layer | Verified Baseline | Peer Requirement (`@canvexa/react-native`) |
|---|---|---|
| Node.js / pnpm | Node `22.22.1`, pnpm `12.21.0` | — |
| TypeScript | `6.0.3` | — |
| React / React Native | React `19.3.0`, React Native `0.88.1` (Hermes), Expo `58.1.0` | `react >=19.0.0`, `react-native >=0.82.0` |
| Skia Renderer | `react-native-skia` `3.13.1` (Graphite backend) | `react-native-skia >=3.13.0` |
| Worklets & Gestures | `react-native-reanimated` `4.8.0`, `react-native-worklets` `0.14.1`, `react-native-gesture-handler` `3.3.0` | `reanimated >=4.0.0`, `worklets >=0.14.0`, `gesture-handler >=3.0.0` |
| Core Runtime Deps | `saxes` `6.0.0`, `svgpath` `2.6.0` | Bundled via `@canvexa/core` |
| Optional Media | `expo-video` `^58.0.14`, `expo-audio` `^58.0.12` | Optional peers (`>=58.0.0`) |

> **Why `react-native-worklets >=0.14.0`?**
> Upstream `react-native-worklets` 0.14.0+ includes [PR #10854](https://github.com/software-mansion/react-native-reanimated/pull/10854), which resolves cross-runtime `serializableMappingCache` retention cycles without requiring local patches.

## Platform Support

| Platform | Graphics Backend | Minimum Version | Notes |
|---|---|---|---|
| **iOS** | Metal (via Skia Graphite) | iOS `16.4+` | Verified on iOS Release simulators and physical devices (120 Hz Metal). |
| **Android** | Vulkan `1.1+` (via Skia Graphite) | Android API `26+` (`minSdk 26`, `targetSdk 36`) | Devices without Vulkan 1.1 automatically render `DefaultGpuUnavailableView` (or a custom fallback). |

## Current Release Scope Notes (`0.1.0`)

- External consumers can install `@canvexa/core` and `@canvexa/react-native` with **zero local patches**; optional Skia memory-trimming patches used in the monorepo benchmark are tracked upstream in [Upstream Skia Patches](upstream-patches.md).
- Automated unit/regression suites (106 files / 538 Vitest tests, worklet Babel scope verification, and standalone `.tgz` consumer builds) run continuously on CI.
- Extended physical-device verification (such as broad low-end device matrices, physical IME / screen-reader edge cases, and iOS 30-minute soak testing) continues to expand across `0.1.x` releases.
