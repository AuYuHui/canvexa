# ADR-07: P0/P1 发布范围划分、支持边界与兼容矩阵

- **状态**：Accepted（P0/P1/P2 范围、平台最低门槛与状态口径冻结；当前 M0/M1/M2/M3 Gate 均为 `BLOCKED`，真实硬件签收已按项目阶段显式延后）
- **日期**：2026-12-03
- **规格依据**：实施与验收规范 v1.1 §1.3、§2.1–2.2、§14.1–14.2、§16.1、§17.1–17.3、§18.1–18.2
- **工程基线**：`734444b`（构建锁与矩阵见 [compatibility-matrix.md](../compatibility-matrix.md)）
- **Owner**：Release Governance & Project Owner
- **关联 Gate**：M0、M1、M2（WP17.P0）、M3（WP17.P1）、M4

## 1. 问题与约束

通用画布引擎覆盖图形、排版、连接、编辑、原生控件、媒体与性能优化等数十项能力，若不冻结清晰的发布分层、硬件边界与诚实状态口径，极易出现三类失控：

1. **范围漂移与降标过关（§14.1、§17.3）**：将 P0 必选项（如受限原位 `TextInput`、基础无障碍语义、外部公开 SDK）因测试失败临时挪入 P1，或用 P1 未交付阻断 P0。
2. **平台支持虚报（§1.3、ARC-21）**：仅凭 OS 版本号宣称 Android 兼容而忽略 Vulkan 1.1 驱动要求；或在 Expo Go / 开发模式 / 模拟器上宣称生产 Release 兼容。
3. **状态失真（§2.2、ARC-22）**：将仅有单元测试或模拟器证据的条目误标为 `PASS`，或把尚未实现的 P2 能力宣传为已支持。

## 2. 已固定的选择

### 2.1 三层发布范围与独立 Gate（保留全部稳定 Feature ID）

| 里程碑 / 版本 | 范围与条目数 | 独立 Gate 与发布准则 |
|---|---|---|
| **M0（技术准入）** | WP0 + WP1 | 冻结唯一生产宿主（ADR-01）、上游源码/许可审计、兼容与测量矩阵；关键恢复/输入/受限原位平台能力未成立前不宣称准入 |
| **M1（最小纵向切片）** | §14.3 闭环 | 同一公开 SDK 完成自定义卡片 + 端口/连线 + 拖拽（含 JS stall）+ 受限原位文本 + Undo/Redo + JSON 重载，零 demo 私有通道 |
| **M2 / P0（首个可用 SDK）** | 27 项 P0 Feature ID（[p0.md](../releases/p0.md)） | 全部 P0 Feature + 适用 ARC-01–22 + FUNC-01–15 / PERF / REV + 独立 Consumer Release 证据 + WP17.P0 签收；不等待 P1 |
| **M3 / P1（完整编辑创作版）** | 18 项 P1 Feature ID（[p1.md](../releases/p1.md)） | 全部 P1 Feature + 受影响 P0 回归 + WP17.P1 签收；共享底层改动必须重跑 P0 契约 |
| **M4 / P2（高阶独立扩展）** | 16 项 P2 Feature ID（4 项已出提案 `SPECIFIED` + 12 项 `NOT_STARTED`，[p2.md](../releases/p2.md)） | 按能力独立提案、独立冻结支持域与独立验收；未实现前严禁宣传为已支持 |

### 2.2 平台、OS 与图形后端最低支持边界

| 维度 | 冻结基线（[compatibility-matrix.md](../compatibility-matrix.md)） | 强制排除与核验规则 |
|---|---|---|
| **应用与工具链** | Node 22.22.1、pnpm 12.21.0、TypeScript 6.0.3、Expo 58.1.0、RN 0.88.1、React 19.3.0、Hermes | 仅接受自定义 Development Build / Release 原生构建；**Expo Go 不作为验收环境** |
| **图形与交互依赖** | `react-native-skia@3.13.1`（Graphite/Dawn）、Reanimated 4.7.1、Worklets 0.13.0、Gesture Handler 3.3.0 | 严禁同时安装 `@shopify/react-native-skia`；发布前核对传递原生许可证（Skia/Dawn） |
| **iOS 最低要求** | Deployment Target **iOS 16.4+**，Metal 后端（Xcode 27.1 / CocoaPods 1.17.0） | 最终下限取全部依赖最大值；须覆盖边界/低内存、主流 60 Hz、高刷 120 Hz 真机档位 |
| **Android 最低要求** | 合并 Manifest **minSdk 26（Android 8.0）**、targetSdk 36、compileSdk 37、**Vulkan 1.1 required**（AGP 9.2.1 / NDK 27.1） | 取消 Android 7 目标；不可仅凭 API 26 宣称兼容，须连同 Vulkan 特性、驱动与多 GPU 核验 |
| **不支持 GPU / 故障** | 检测 `Skia.gpu.isAvailable` 与首次有效帧初始化 | 必须呈现显式非画布错误界面与文档恢复入口；真机不支持设备与故障注入分别建账 |

### 2.3 诚实状态口径与实机延后边界（Real-Device Deferred）

- **Feature 状态枚举（§2.2）**：仅使用 `NOT_STARTED` / `IN_PROGRESS` / `PASS` / `FAIL` / `BLOCKED` / `NOT_IN_RELEASE`。
- **禁止提前标 `PASS`**：模拟器与单元测试可证明协议正确性、渲染/命中逻辑、公共 SDK 打包与零私有导入，但**不能替代真机呈现、输入因果延迟、真机 IME/外设、真机冷态重置与 30 min 长稳**。
- **当前显式延后的实机门槛**（记录于 [feature-parity-matrix.md](../feature-parity-matrix.md) 与各 Release Manifest）：
  1. 完整物理设备矩阵（iOS 16.4 边界、主流 60 Hz、iPhone 18 Pro 120 Hz [受 CoreDevice 4016 阻断]、Android API 26/Vulkan 1.1 边界、主流 60 Hz 与第二 GPU 驱动、真机不支持 GPU 设备）。
  2. 硬件 Compositor 呈现与 input-to-visible 延迟（`MTLDrawable.presentedTime` / `UITouch.timestamp` / Perfetto `FrameTimeline` 内容关联、B02/B06 实机达标）。
  3. 双端 30 min 混合真机 soak 与 `heapprofd` / Metal GPU 归因（H1-02）。
  4. B10 5× 硬件冷启重置矩阵与真实 CJK/Arabic IME、物理键鼠/Apple Pencil、真机 TalkBack/VoiceOver、真实驱动 `gpu.lost`。
  5. WP17.P0 / WP17.P1 最终二进制传递许可审计与签名真机发布签收。

## 3. 候选及排除理由

| 候选方案 | 排除理由 |
|---|---|
| 将 P0 与 P1 捆绑为单一里程碑一起发布 | 阻塞核心 SDK 可用性验证与外部消费端早期闭环，违背 §14.1 分阶段独立 Gate 原则。 |
| 为兼容 Android 7 / OpenGL ES 设备保留 Skia V2 Ganesh 兼容层 | 违反 §1.3 与 ARC-18，造成双图形后端维护灾难与不可控行为分叉。 |
| 在模拟器全绿后直接将 P0/P1 Feature 标记为 `PASS` | 违反 §2.2、§17.3 与 ARC-22 诚实证据红线；模拟器全绿只代表完成代码与模拟器阶段，真机未签收前仅可标 `IN_PROGRESS` 或 `BLOCKED`。 |

## 4. 官方 API 与锁定版本

- **上游参考冻结**：Leafer Core 2.3.4 (`e416702`)、Leafer UI 2.3.4 (`32f360d`)、Leafer-in 2.3.4 (`4b94e5b`)、xyflow system 1.0.1 (`9635a06`)、React Native Skia 3.13.1 (`13bdf30`)，全量 56 个抽查文件与补丁哈希已归档至 [upstream-source-audit.json](../wp/WP00/P0/evidence/upstream-source-audit.json)。
- **治理文档**：[compatibility-matrix.md](../compatibility-matrix.md)、[provenance.md](../provenance.md)、[p0.md](../releases/p0.md)、[p1.md](../releases/p1.md)、[p2.md](../releases/p2.md)、[review-traceability.md](../review-traceability.md)、[feature-parity-matrix.md](../feature-parity-matrix.md)。

## 5. 实验输入

- **构建与锁文件核验**：根目录 `pnpm-lock.yaml`、iOS/Android Release 原生构建、`examples/react-native-consumer` 离线 `.tgz` 安装构建。
- **能力对标审计**：对照 Leafer / xyflow 官方文档与固定源码核对 P0 15 组 FUNC 与 18 项 P1（[leafer-xyflow-audit.md](../releases/leafer-xyflow-audit.md)）。

## 6. 原始结果与已验证证据

- **构建基线**：iPhone 18 Pro Max (iOS 27.0) 与 SDK 58 ARM64 (Android API 36) Release 模拟器首帧及全量测试套件构建通过；Android 合并 Manifest 确认 `minSdk=26`、`Vulkan 1.1 required`；iOS 签名 Release 确认 `MinimumOSVersion=16.4`（[compatibility-matrix.md](../compatibility-matrix.md)、[release-profile.md](../wp/WP00/P0/release-profile.md)）。
- **当前总账快照（2026-12-04，Stage 1–4 代码与双端 Release 模拟器全绿后）**：
  - 全工作区自动化：**93/93 文件、426/426 Vitest 用例 PASS** + 4/4 Python 测试 PASS + **340-worklet Babel 作用域零未绑定全局审计 PASS** + `pnpm lint` / `typecheck` / `check-file-length.mjs` 全通过 + 外部打包消费端 iOS/Android Expo Hermes 构建均 PASS。
  - 双端 Release 模拟器（iOS 27.0 + Android API 36）：iOS/Android 四阶段录制故障恢复、20 轮 `CanvasResourceLedger` 零泄漏探针、`DefaultGpuUnavailableView`、P1 位图遮罩/组隔离/PNG 导出（568×440）、±1M Floating Origin、收敛后 M1 SDK + 原位编辑 + 语义 + 网格全部 PASS。
  - **诚实发布口径（§2.2 / ARC-22）**：因物理真机签收延后，P0 共 27 项仍为 24 `IN_PROGRESS`、3 `BLOCKED (real-device deferred)` [`P0-NATIVE-01`/`P0-CUSTOM-02`/`P0-PERFORMANCE-02`]、**0 `PASS`**；P1 共 18 项为 18 `IN_PROGRESS`、**0 `PASS`**；P2 共 16 项为 4 `SPECIFIED`、12 `NOT_STARTED`；Review R01–R12 全部 `IMPLEMENTED`（代码+模拟器闭环）、**0 `VERIFIED`**（[review-traceability.md](../review-traceability.md)）。

## 7. 失败模式、退路与当前缺口

- **失败与退路**：任一 P0 必选项或适用 ARC 失败时对应发布 Gate 自动阻断；未覆盖的设备档位禁止写进对外兼容声明。
- **剩余缺口（全部已收敛至实机与最终发布治理）**：
  1. Stage 1–4 规划的全部代码/API/模拟器缺口已清零。
  2. 全部实机门槛（§2.3 所列物理机型矩阵、硬件呈现/输入延迟、30 min 物理长稳、B10 硬件冷态、物理 IME/外设/读屏/驱动丢失）及 WP17.P0 / WP17.P1 最终二进制传递许可审计（Skia/Dawn）待真机环境就绪后执行签收。

## 8. 影响的 Feature / ARC / REV

- **Feature**：全部 27 项 P0、18 项 P1、16 项 P2 Feature ID（完整映射见 [feature-parity-matrix.md](../feature-parity-matrix.md)）
- **ARC**：`ARC-18`、`ARC-21`、`ARC-22`（及全量适用红线治理）
- **REV**：`REV-18`（及 R01–R12 总门槛）

## 9. 回滚或迁移条件

- 如后续需调整任一 P0/P1 条目的发布归属或最低 OS/GPU 要求，必须经本 ADR 修订、记录受影响的 Feature/Test ID 与兼容性影响，并重新执行受影响版本的 WP17 验收；不得在未记录 ADR 的情况下静默削减已承诺范围。
