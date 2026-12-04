# 上游依赖补丁审计登记表（H1–H2）

本表依据 Canvexa H1–H2 底层补丁审计与收敛流程建立，覆盖对照基线 `4e215dd728b7f2f5670c9d8d8c686e9ad343bc77`、补丁候选 `1bfe5c4d08416af25a8e2c30e2c755dfbc45fca9` 以及经实测裁剪后的最小必要补丁集（锁文件 SHA-256 `9c54ce929ea854f7fef9828629b538f817a90defa6dabc7d0fee75fcf80c5b65`）。完整双端物理真机原始对照数据见 [H1–H2 补丁隔离与真机实测证据](evidence/h1-h2-patch-audit-evidence.json)。

## 1. 最终最小必要补丁总览

| 上游包与版本 | 初始状态（`1bfe5c4`） | 最终状态（本轮收敛后） | 决策依据 |
|---|---|---|---|
| `saxes@6.0.0` | `patches/saxes@6.0.0.patch` | **已删除** | `packages/core/tsconfig.json` 开启 `skipLibCheck: true`；`packages/core/dist/svg-import.d.ts` 零导出 `saxes` 类型，零运行时影响 |
| `react-native-worklets@0.13.0` → **`0.14.1`** | `patches/react-native-worklets@0.13.0.patch`（512 行） | **已删除**（升级至未打补丁的官方 `0.14.1` + `reanimated@4.8.0`） | 跨 Runtime `serializableMappingCache` 引用环已在官方 `0.14.0+` 修复（[PR #10854](https://github.com/software-mansion/react-native-reanimated/pull/10854)）；Candidate C（零 Worklets 补丁、零主动 GC）在 Redmi `23049RAD8C` 物理真机通过完整 30 分钟 E12 混合长稳（暖态 PSS 净增 `+15,188 KiB ≤ 32,768 KiB`，Lap 2→Lap 9 净变化 `−5,154 KiB`）；Android `onTrimMemory` 已有上游 [Issue #11501](https://github.com/software-mansion/react-native-reanimated/issues/11501) / [PR #11758](https://github.com/software-mansion/react-native-reanimated/pull/11758) |
| `react-native-skia@3.13.1` | `patches/react-native-skia@3.13.1.patch`（213 行） | **唯一保留补丁**（SHA-256 `756f6e314558a397958448401f33ad9cd8914d560f7455ad50c216641f224b9c`） | 含 66 行生产资源修复（上游 `v3.14.0`/`main` 仍未合入）与 147 行 iOS Metal 诊断弱符号钩子（外部 `.tgz` 消费端零依赖） |

---

## 2. 保留补丁分项登记

### 2.1 `react-native-skia@3.13.1` — 生产资源修复部分（66 行）

| 审计字段 | 内容 |
|---|---|
| **上游包名与精确版本** | `react-native-skia@3.13.1`（`https://github.com/wcandillon/react-native-skia`） |
| **上游源码提交 SHA** | `13bdf30`（tag `v3.13.1`） |
| **补丁文件与 SHA-256** | [patches/react-native-skia@3.13.1.patch](../../../../patches/react-native-skia@3.13.1.patch) · `756f6e314558a397958448401f33ad9cd8914d560f7455ad50c216641f224b9c`（与 §2.2 共存于同一 pnpm patch 文件，生产资源部分占第 97–213 行） |
| **修改文件列表** | `cpp/rnskia/RNDawnContext.h`、`cpp/rnskia/RNSkGpuPurge.h`、`cpp/api/JsiSkApi.h`、`cpp/api/JsiSkParagraphBuilder.h` |
| **修改动机与最小复现** | 1. **Upload Recorder 未修剪（`RNDawnContext.h`）**：`DawnContext::submitRecording()` 仅对 `threadSlot().recorder` 调用 `trimThreadIfDue()`，遗漏图像纹理上传所用的 `uploadSlot().recorder`。在 B03（100 张图）与 E12 反复挂载/卸载后，上传 recorder 暂存缓冲滞留。<br>2. **全局 ImageProvider 缓存清理（`JsiSkApi.h`、`RNSkGpuPurge.h`）**：`Skia.purgeGpuResources()` 与 `RNSkGpuPurge::run()` 未先调用 `ImageProvider::invalidateAll()`，导致进程级 128 MiB Graphite 图像缓存持有的纹理无法随最后画布卸载及时归还至 upload recorder。<br>3. **`ParagraphBuilder.dispose()`（`JsiSkParagraphBuilder.h`）**：上游未暴露确定性析构方法，B11 密集文本重排依赖 Hermes GC 延迟回收 C++ `ParagraphBuilder` 与 `FontCollection` 引用；新增幂等 `dispose()` 及 `requireBuilder()` 释放后安全抛错检查。 |
| **运行时影响范围** | 仅影响 Skia Graphite 纹理上传队列修剪、显式调用 `Skia.purgeGpuResources()`（SDK 侧已按 `hasActiveGraphiteViews()` 引用计数门控，仅最后一个 `GraphiteCanvas` 卸载时触发）以及显式调用 `ParagraphBuilder.dispose()`。 |
| **已验证平台与构建** | 1. **Android arm64 Release 真机**（Redmi `23049RAD8C`，Android 15 / API 35 / Adreno 725 / 120 Hz）：H1-03C 隔离对照（A→C 使 B03 4 轮静置 PSS 下降 `8,177 KiB`、峰值 PSS 下降 `9,256 KiB`；B02 零回退）、B11 10× 重排零增长（`Alloc −1,244 KiB / PSS −1,112 KiB / Gfx 0`）、B07 恢复 `333.43 ms`、B02/B06 FrameTimeline 120 Hz、Candidate C 30 分钟 E12 混合长稳 `PASS`（`+15,188 KiB ≤ 32,768 KiB`）。<br>2. **iOS Release 真机**（iPhone 18 Pro，iOS 27.2.1 Metal / 120 Hz）：M1 Drawable、B05 9 事件交接、B02 5×（`p95 = 8.340–8.341 ms`）、B06 p1/p2（`p95 = 8.340–8.341 ms`）、B10 5× 冷启全部通过。 |
| **已知风险与副作用** | `ImageProvider::invalidateAll()` 作用于进程级单例缓存；若多 `CanvasView` 并存期间误调 `purgeGpuResources()`，会迫使存活画布重新上传纹理。SDK 已在 `packages/react-native/src/graphite-active-views.ts` 实施活跃视图引用计数保护，禁止单视图卸载时触发全局 purge，并通过 `packages/react-native/test/h1-h2-hardening-regressions.test.ts` 回归锁定。`ParagraphBuilder.dispose()` 释放后继续调用 `build/addText/pushStyle/pop/reset` 将抛出 `"Attempted to access a disposed object."`，不损坏已生成的 `SkParagraph`。 |
| **对公共 API / 外部消费端的影响** | **零破坏性变更**。外部消费端无需打补丁即可构建运行（`examples/react-native-consumer` 零补丁 `.tgz` 打包 iOS/Android 与真机/模拟器运行均已验证）：SDK 对 `Skia.purgeGpuResources` 与 `ParagraphBuilder.dispose` 均做 `typeof === 'function'` 能力探测，缺失时安全降级为上游默认 10s reaper / GC 回收。 |
| **上游修复或 PR 计划** | 已拆分为 3 个独立上游 PR 提交至 `wcandillon/react-native-skia`（`main`）：<br>1. Upload Recorder 修剪：[wcandillon/react-native-skia#4590](https://github.com/wcandillon/react-native-skia/pull/4590)<br>2. `ImageProvider::invalidateAll()` 接入 GPU purge：[wcandillon/react-native-skia#4591](https://github.com/wcandillon/react-native-skia/pull/4591)<br>3. 原生 `JsiSkParagraphBuilder::dispose()`：[wcandillon/react-native-skia#4592](https://github.com/wcandillon/react-native-skia/pull/4592) |
| **删除或回退条件** | 上游合入 `#4590`、`#4591`、`#4592` 并发布包含三者的 `react-native-skia` 版本后，升级锁定版本、删除对应 4 个文件 hunk 并复测 B03 20 轮、B11 10× 与 E12 30 分钟长稳。 |

### 2.2 `react-native-skia@3.13.1` — iOS Metal 呈现诊断钩子（147 行，仅 Benchmark 使用）

| 审计字段 | 内容 |
|---|---|
| **上游包名与精确版本** | `react-native-skia@3.13.1`（同上，第 1–96 行） |
| **修改文件列表** | `apple/SkiaView.mm`、`cpp/rnskia/RNSkWindowSurface.cpp` |
| **修改动机** | 为 Benchmark 采集真实 `MTLDrawable.presentedTime`、surface 变更标记与目标 scene 帧纹理回读提供非侵入弱符号探针（`CanvexaCreateProbeLayer`、`CanvexaProbeSurfaceChanged`、`CanvexaCopyDrawableTexture`）。 |
| **运行时影响范围** | 仅 `TARGET_OS_IOS` 且进程链接 Benchmark 探针符号时激活；符号使用 `__attribute__((weak_import))`，在普通业务 App / 外部 Consumer 中解析为 `NULL` 并退化为原生 `[CAMetalLayer layer]` 路径。 |
| **对外部消费端的影响** | **无任何依赖**；发布公开 SDK 包 `@canvexa/react-native` 不要求消费端应用安装此补丁。 |
| **删除条件** | 上游 `react-native-skia` 提供官方 Metal presentation timestamp 回调 API，或将 Benchmark 呈现观测迁移至外部符号拦截后删除。 |

---

## 3. 已审计并移除的补丁记录

### 3.1 `patches/saxes@6.0.0.patch`（已删除）

- **原动机**：绕过 `saxes@6.0.0` 在 TypeScript 6 下对 Node `Buffer` 类型声明的检查报错（上游仓库已归档维护停滞，[lddubeau/saxes#143](https://github.com/lddubeau/saxes/issues/143) / PR `#120`）。
- **替代方案**：在 `packages/core/tsconfig.json` 中启用 `"skipLibCheck": true`，并核验 `packages/core/dist/svg-import.d.ts` 不暴露任何 `saxes` 类型。
- **验证**：全工作区 `pnpm run typecheck`、`pnpm run lint`、`pnpm run test` 与外部 `.tgz` Consumer 构建全绿。

### 3.2 `patches/react-native-worklets@0.13.0.patch`（512 行，已删除）与阶段性 `@0.14.1.patch`（已删除）

- **审计发现（H1-03A）**：
  1. **Serializable WeakRef 与 Worklet 持久化（169 行）**：原补丁将 `serializableMappingCache` 非持久化值改为 `WeakRef(clone)` 并将 `createSerializableWorklet` 默认持久化改为受 `shouldPersistRemote` 控制。上游 `react-native-worklets@0.14.0+` 已通过 [PR #10854](https://github.com/software-mansion/react-native-reanimated/pull/10854)（`RemoteFunctionBearingEntry` + `WeakRef`）在官方完整修复了 `worklet → serializableMappingCache → RetainingSerializable → RemoteFunction → RN callback` 跨 Runtime 引用环。升级至 `react-native-reanimated@4.8.0` + `react-native-worklets@0.14.1` 后直接消除了全部 169 行 JS/TS 缓存契约分叉风险。
  2. **原生并发缺陷修复与复核**：审计原 0.13.0 C++/Kotlin 补丁时发现两处真实并发隐患——(a) `RuntimeManager::getAllRuntimes()` 返回的 worker runtime 未检查异步队列非空即 `schedule()`；(b) `handleMemoryPressure()` 在 UI 线程 lambda 中捕获 `weak_from_this()`（`WorkletsModuleProxy`），存在在 `acquireRuntimeLock()` 内于 UI 线程触发 `~WorkletsModuleProxy()` 的风险。
  3. **H1-03C 隔离对照与 30 分钟 E12 决策**：在 Redmi `23049RAD8C` 真机 4 轮隔离对照中，Worklets 原生补丁（Hermes `8 MiB` `GCConfig` + `onTrimMemory` + `__workletsCollectGarbage`）主要带来约 `11–13 MiB` `Unknown` PSS（Hermes 匿名 mmap 驻留）与 `6–7 MiB` `Native Heap Alloc` 下降；而**零 Worklets 补丁、零主动 GC 的 Candidate C 在同机 30 分钟 E12 混合长稳中以暖态 PSS `+15,188 KiB`（远低于 `32,768 KiB` / `35,241 KiB` 门槛，Lap 2→9 平台变化 `−5,154 KiB`）直接 PASS**，且系统真实 `am send-trim-memory RUNNING_CRITICAL` 下 Android/RN 原生机制已将 `Native Heap Alloc` 从 `85,555 KiB` 回收至 `56,504 KiB`（`−29,051 KiB`）。
  4. **最终处置**：彻底移除 `patches/react-native-worklets@*.patch`，避免长期维护 C++/Kotlin 分叉；同时删除了 SDK 与 Benchmark 正常卸载路径中的全部 4 处 `__workletsCollectGarbage()` 主动 GC 调用，严格遵守 §3 与 §4.3 规范。待上游 [PR #11758](https://github.com/software-mansion/react-native-reanimated/pull/11758) 合入后可自然获得跨 Worklet Runtime 的 `onTrimMemory` 收益。
