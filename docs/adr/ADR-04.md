# ADR-04: NativeInputAdapter 物理接线与受限原位编辑支持域

- **状态**：Accepted（Stage 1A / 1C / 2A / 3–4 已将受限原位 `TextInput` Host、完整状态机、`DEFERRED_COMPOSITION`、`EditSession` 草稿恢复及语义唯一 Owner 全部收敛进公开 SDK 并通过双端 Release 模拟器验证；`P0-NATIVE-01` / `P0-CUSTOM-02` 仍因真机逐帧覆盖与物理 IME 签收延后保持 `BLOCKED`）
- **日期**：2026-12-03
- **规格依据**：实施与验收规范 v1.1 §7.1–7.5、§12.1–12.6、§18.1–18.2
- **工程基线**：`734444b`
- **Owner**：Native Input, IME & Semantics Owner
- **关联 Gate**：M0（WP1）、M1、M2（WP7 / WP13）

## 1. 问题与约束

在 Skia V3 主画布上集成真实原生控件（特别是系统 `TextInput`、中文/复杂脚本 IME 及 `ScrollView` / `Slider` / `Button`）存在四个硬性平台物理边界：

1. **物理事件不可伪造重放（ARC-05、ARC-06、§7.1）**：iOS `UITouch.view` 绑定初始接收视图、Android `ViewGroup` 父级拦截会向子视图发送 `ACTION_CANCEL`；绝不能用透明层吞掉触摸再伪造事件派发，也不得在首次点击 Skia 表示时重放第一次 `DOWN`。
2. **跨通道呈现不同步（ARC-10、ARC-11、§12.2）**：Skia Graphite 录制/提交与 RN 原生视图树分属不同更新通道；`onLayout`、React commit、`submit()`、`pendingFrames === 0` 或固定 `setTimeout` 均不能充当目标帧已上屏的 ACK。
3. **IME 草稿与文档权威隔离（§12.4、REV-14）**：composing 期间不可用旧 Document props 覆写受控 `TextInput`，不可把每次按键当成独立事务，更不能在 IME 状态未知时盲目卸载或重挂载销毁候选态。
4. **支持域诚实声明（ARC-21、§2.1、§12.1）**：屏幕模式（Screen Editor）是超范围变换或故障时的明确降级形式，绝不可用 Screen Editor 的通过冒充 P0 受限原位编辑（In-place）通过。

## 2. 已固定的选择

### 2.1 `NativeInputAdapter` 物理接线契约

- 每个原生输入控件通过可序列化 `NativeInputAdapterManifest` 注册（声明 `adapterKey`、`componentKey`、`componentKind` [`rn-core` / `rngh-wrapped` / `custom-native`]、`regionModel`、`supportedTransforms`、`supportedClips`、`gestureBindingKey`、`supportsOriginalTouchStream` 与 `supportEvidenceId`），由可信平台层解析到真实原生子视图与 RNGH recognizer 关系（避免重复包裹 `Native` gesture 与双向等待死锁）。
- 路由请求严格绑定 `(documentGeneration, elementGeneration, routeEpoch)`，涉及呈现交接时同时核对 `(surfaceGeneration, gpuGeneration)`；取消或退出后任何旧 `routeEpoch` 回调一律丢弃。
- **首次点击协议（REV-10）**：点击 Skia 表示仅触发“请求进入编辑”→ 完成当前点击 → 准备并挂载 Host → 达标后请求 focus，默认光标置末；已 `ACTIVE` 时的点击直接按平台原生流交给控件，P0 不从已激活 Native 控件抢回第二指。

### 2.2 P0 受限原位 `TextInput` 支持域与静态相机门槛

- **单实例上限**：P0 原位 `TextInput` Host 所有挂载状态（含 `PREPARING` / `READY_HIDDEN` / `ACTIVATING` / `ACTIVE` / `SUSPENDED` / `RETIRING`）合计 **≤ 1**，待处理请求 ≤ 1。
- **几何与合成限制**：仅支持完全覆盖编辑区域的**不透明矩形**背景、正向平移与正向均匀缩放至声明的屏幕编辑尺寸；提交给 Yoga 前按设备像素栅格对齐（目标误差 ≤ 0.5 dp）。明确拒绝旋转、skew、镜像、圆角/复杂 clip、半透明混合及 `Skia A < Native B < Skia C` 任意层叠穿插。
- **静态相机前提**：进入前必须结束相机惯性/动画与冲突手势并固定有效 pose；`ACTIVE` 期间拒绝直接改变 pose 的相机/祖先动画，需先安全退出或转 screen 模式再导航。
- **能力门槛分离**：
  - P0 受限原位 `TextInput` 与 Screen 模式（`TextInput` / `ScrollView` / `Slider` / `Button`）分别建账验收；
  - 随相机运动的原位 Native、多原位实例及 `ScrollView`/`Slider`/`Button` 原位形态均为独立 capability gate，未通过前不声明支持。

### 2.3 Host 状态机、`DEFERRED_COMPOSITION` 与超时策略

```text
UNMOUNTED -> PREPARING -> READY_HIDDEN -> ACTIVATING -> ACTIVE
ACTIVE -> SUSPENDED -> ACTIVATING (同一有效实例/会话)
ACTIVE / SUSPENDED / PREPARING / READY_HIDDEN / ACTIVATING -> RETIRING -> UNMOUNTED
```

- **最小可执行交接**：进入时以不透明原位背景覆盖保留的 Skia 表示（避免先挖空闪白）；提交退出时在 `RETIRING` 阶段保持覆盖并禁用覆盖层输入与无障碍资格，待目标 `SceneStamp` 经平台验证的呈现/窗口信号确认且 `routeEpoch` 匹配后才卸载覆盖层。
- **IME 保护与 `DEFERRED_COMPOSITION`**：`composing` 为 `'active'` 或 `'unknown'` 时，严禁因导航、LOD、culling 或准备超时强行重挂载/卸载销毁原实例；无法安全转换至 screen 模式时立即返回 `DEFERRED_COMPOSITION`，保留原实例与草稿，直至用户结束输入或收到已验证的原生完成信号。
- **故障截止超时**：冻结 `prepareTimeoutMs = 2000`、`focusTimeoutMs = 1000`（仅作故障截止时间，绝非等待后假定上屏的 sleep）。超时取消当前 `routeEpoch`、保留稳定 Skia 表示；若已有草稿则保留至可恢复/screen 状态。
- **EditSession 草稿边界**：草稿、选区、composing 与 `draftRevision` 归 [text-edit.ts](../../packages/core/src/text-edit.ts) 管理；外部修改无关属性允许继续编辑，外部修改同一文本属性立即转 `conflicted` 并保留草稿、禁止静默覆盖；Undo 作用域明确隔离（会话内原生 Undo 与全局 Document Undo 互斥）。

## 3. 候选及排除理由

| 候选方案 | 排除理由 |
|---|---|
| 仅交付全屏 Screen Modal 编辑器并标为 P0 原位通过 | 违反 §2.1、§12.1 与 §17.3 硬规则：Screen Editor 只是明确降级模式，不得替代 P0 必过的受限原位路径。 |
| 透明叠层吞掉触摸后用 JS 模拟发送给 `TextInput` | 破坏系统选区、长按放大镜、IME 组合态与 responder 链，违反 ARC-06 与 §7.1。 |
| 随相机实时缩放/平移的动态原位 `TextInput`（共享 SharedValue 同步） | 尚未证明跨 Surface GPU backlog + 相机惯性下的同屏时间一致性，仅共用 SharedValue 存在明显拖影错位，保留为独立 gate。 |
| 固定 `setTimeout(100)` 或 `pendingFrames === 0` 后卸载覆盖层 | 已证实 JSI `submit()` 无入队回执且旧代际丢弃亦计入 done，固定延时会在高负载下造成闪白或旧文本回闪，违反 ARC-11 与 §12.3。 |

## 4. 官方 API 与锁定版本

- **依赖**：`react-native@0.88.1`（`TextInput` / Accessibility API）、`react-native-gesture-handler@3.3.0`（`Native` / `Manual` gesture 关系）、`react-native-skia@3.13.1`（iOS `MTLDrawable.presentedTime` / Android `TextureView` + `PixelCopy`）。
- **核心与宿主模块**：[packages/core/src/native-input.ts](../../packages/core/src/native-input.ts)（支持 `mode: 'screen' | 'in-place'`、`componentKind`、`InputPolicy` 与 `validateInPlaceNativeEligibility`）、[packages/core/src/text-edit.ts](../../packages/core/src/text-edit.ts)（含 `'committing'`、`exportDraft`/`restoreDraft`、显式冲突解决与 `DEFERRED_COMPOSITION` 守卫）、[packages/core/src/semantics.ts](../../packages/core/src/semantics.ts)、[packages/react-native/src/native-inplace-editor.tsx](../../packages/react-native/src/native-inplace-editor.tsx)（`createInPlaceHostController`/`NativeInPlaceTextEditor`/`evaluateInPlaceSupport`/`editorPlacement`/`NativeFallbackTextEditor`）、[packages/react-native/src/native-screen-input.tsx](../../packages/react-native/src/native-screen-input.tsx)、[packages/react-native/src/canvas-semantics.tsx](../../packages/react-native/src/canvas-semantics.tsx)、[packages/react-native/src/native-text-route.ts](../../packages/react-native/src/native-text-route.ts)、[packages/react-native/src/native-panel-route.ts](../../packages/react-native/src/native-panel-route.ts)。`apps/benchmark/src/sdk-text-editor.tsx` 已收敛委托至公开 SDK。

## 5. 实验输入

- **B05 Native 固定负载**：1,000 元素、20 张可见混合卡片、15 条连线，fixture SHA-256 `f5e8c33c7ba4d7b48c8ad853ee217e6fb0b905a610add5c7f53862857d7c23f2`（[b05.md](../profiles/b05.md)）。测试流程：Card 01 首次点选 → 输入草稿 → 竞争点按 Card 02 验证单实例保留 → 取消保持 Revision 1 → Card 02 提交一次进入 Revision 2 → 窗口/drawable 确认后卸载覆盖 → JSON 重载。
- **M1 原位与首次点选回归**：简体拼音候选态、双指同时点击不触发编辑器（[m1.md](../profiles/m1.md)）。
- **Screen 控件面板**：独立消费 App 中同一屏幕面板内的 `ScrollView`、`Slider`、`TextInput`、`Button` 原始触摸与取消（[native-screen-input.md](../profiles/native-screen-input.md)、[native-screen-controls.md](../profiles/native-screen-controls.md)）。

## 6. 原始结果与已验证证据

| 验证项 | 环境 | 观测结果 | 证据来源 |
|---|---|---|---|
| B05 竞争点按、取消、提交与像素对齐 | Android API 36 & iOS 27.0 Release 模拟器 | 全程仅 1 个原位输入框；像素对齐后原生布局最大误差 Android 0.181 dp、iOS 0.150 dp（≤ 0.5 dp）；窗口读回依次确认 `1:2`/`1:3`/`2:1` 与 `routeEpoch` 匹配后卸载 | [b05.md](../profiles/b05.md) · [b05-release-handoff.json](../wp/WP01/P0/evidence/b05-release-handoff.json) |
| iPhone 真机 Metal drawable 退出屏障 | iPhone 18 Pro · iOS 27.2.1 签名 Release | 多次记录 `editor-focused` → `drawable-scene-presented`（`2:2`，23.16–24.91 ms）→ `editor-overlay-removed`，路由 1 与 Surface/GPU 代际 1 匹配 | [measurement-coverage.md](../wp/WP01/P0/measurement-coverage.md) · [ios-device-editor-handoff.jsonl](../wp/WP01/P0/evidence/ios-device-editor-handoff.jsonl) |
| Android 真机软键盘提交与双处读回 | Redmi 23049RAD8C · Android 15/API 35 | 系统软键盘提交后 TextureView + PixelCopy 双处读回 `2:2`（69.31 ms，路由 1）后退出，重载保持 `3:1` / Revision 2 | [android-device-editor-window.json](../wp/WP01/P0/evidence/android-device-editor-window.json) |
| Screen `TextInput` / `ScrollView` / `Slider` / `Button` | 双端独立 Consumer Release 模拟器 | 焦点、失焦保留草稿、原始滚动/Slider 触摸、Button 一次提交、移出取消与重载通过 | [native-screen-input.md](../profiles/native-screen-input.md) · [native-screen-controls.md](../profiles/native-screen-controls.md) |

| 公开 SDK 原位编辑器、状态机与语义切换 | iOS 27.0 & Android API 36 Release 模拟器 + 单测 | `native-inplace-editor.test.ts` / `canvas-semantics.test.ts` / `native-input-and-text-edit.test.mjs` 全通过；双端 Release 模拟器验证收敛后的 M1 SDK（`open-sdk`）与 B05（`open-b05`）原位 `TextInput`、不透明覆盖、语义抽屉与取消恢复 | Stage 1C / Stage 4 双端模拟器探针 |

## 7. 失败模式、退路与当前缺口

- **失败与退路**：遇到旋转/skew/镜像/非均匀缩放/圆角复杂 clip/半透明/初始化超时时，拒绝原位路由并明确降级至 `NativeFallbackTextEditor`（保留草稿）或稳定 Skia 表示，记录具体拒绝原因；提交失败或目标被外部删除时收存草稿而不复活目标。
- **已关闭的代码缺口（Stage 1A / 1C / 2A / 3B）**：原位 `TextInput` Host、完整 §12.3 状态机、`DEFERRED_COMPOSITION`、超时与迟到回调拒绝、`EditSession` 草稿导出/恢复与冲突命令、`CanvasSemantics` 唯一语义 Owner 与键盘/安全区 inset 版本化均已收敛进入 `@canvexa/core` 与 `@canvexa/react-native`。
- **剩余缺口（`P0-NATIVE-01` / `P0-CUSTOM-02` 保持 `BLOCKED (real-device deferred)`）**：双端物理真机逐帧覆盖连续性、iPhone 真实触摸与物理 CJK/Arabic IME 候选态、Android 系统组合输入态、系统取消与第二指边界、真机 TalkBack/VoiceOver 语义切换。

## 8. 影响的 Feature / ARC / REV

- **Feature**：`P0-NATIVE-01`、`P0-NATIVE-02`、`P0-CUSTOM-02`、`P0-SEMANTICS-01`、`P0-TEXT-01`、`P1-TEXT-01`、`P1-INPUT-01`、`P2-COMPOSITION-01`
- **ARC**：`ARC-05`、`ARC-06`、`ARC-10`、`ARC-11`、`ARC-21`
- **REV**：`REV-09`、`REV-10`、`REV-11`、`REV-14`、`REV-20`

## 9. 回滚或迁移条件

- 绝不可通过降低 P0 原位编辑要求或用 Screen Editor 替代原位来规避未关闭缺口（§17.3）。
- 若某一受支持平台上的真机证据表明无法为静态不透明覆盖提供可靠的退出呈现信号，须阻塞对应平台发布或经正式 ADR 修订支持矩阵并保留原始失败证据。
- 未来开放运动相机原位编辑或多原位实例时，必须通过独立 capability gate 与逐帧跨通道 pose（≤ 0.5 dp）实机验收后再解除限制。
