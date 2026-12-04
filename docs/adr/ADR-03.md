# ADR-03: Registry 编译安装、执行域边界与第三方扩展安全

- **状态**：Accepted（Stage 1A / 3A / 4 已补齐 `defineElement`、`engine.use(plugin)`、`PreparedCostEnvelope`、全仓库 340-worklet Babel 作用域零未绑定全局审计及离线 `.tgz` 双端 Expo 打包验证；真机 REV-05 签收延后）
- **日期**：2026-12-03
- **规格依据**：实施与验收规范 v1.1 §6.1–6.5、§13.1、§13.4、§18.1–18.2
- **工程基线**：`734444b`
- **Owner**：Registry & Public SDK Owner
- **关联 Gate**：M1、M2（WP3 / WP5 / WP16）

## 1. 问题与约束

Canvexa 定位为通用原生无限画布 SDK，所有内置图形与第三方业务元素（如卡片、表单、节点）必须平等通过单一 Registry 接入，且受以下约束：

1. **零业务硬编码（ARC-09、ARC-20）**：`@canvexa/core` 与渲染器不得包含业务类型分支或 AI/DAG 耦合逻辑；`@canvexa/core` 必须零 React / RN / Skia 运行时依赖。
2. **禁止隐式跨 Runtime 闭包（ARC-19、§5.1、§6.3）**：RN JS 侧的 `ElementDefinition`（含迁移函数、React Native 组件引用、业务回调与普通 JS 闭包）不得直接传给 UI Worklet Runtime，也不能靠序列化工具隐式捕获。
3. **跨 Runtime 原子安装屏障（REV-05）**：定义注册或热替换时，严禁出现新版 geometry 已生效但 UI 仍运行旧版 hit/renderer 的撕裂状态。
4. **未知元素无损保留与执行信任边界（§6.4–6.5）**：JSON 文档中严禁包含可执行代码；缺少扩展或版本未知时必须无损保留作者数据并渲染受限占位，且外部绘制/命中异常与超预算回调不得拖垮主画布共享录制器。

## 2. 已固定的选择

1. **单一权威 Registry**：内置图元（`group`/`frame`/`box`/`rect`/`ellipse`/`arc`/`line`/`path`/`polygon`/`star`/`pen`/`arrow`/`text`/`image`/`animated-image`/`video`/`audio`/`connector`）与第三方自定义元素（Draw / Composite JSX / Native / Hybrid）统一注册到 [packages/core/src/registry.ts](../../packages/core/src/registry.ts)。`nodeTypes` / `edgeTypes` 仅作为语法糖，不引入第二份 Node Store。
2. **两阶段准备与安装握手（`PreparedElementDefinition`）**：
   - 作者端 `ElementDefinition` 保留在 RN JS，经准备阶段生成纯数据描述符、受控绘制指令表、端口/命中/语义 DTO 及可选的已声明运行时程序清单（[definition-install.ts](../../packages/core/src/definition-install.ts)）。
   - `CanvasEngine.stageDefinitionUpdate(definition, definitionHash)` 产出隔离候选 `PreparedDefinitionUpdate`，携带 `DefinitionInstallManifest`：`{ installId, type, schemaVersion, definitionHash (64-hex SHA-256), abiVersion (PREPARED_DEFINITION_ABI = 1), registryRevision, runtimeHit? }`。
   - 宿主将清单与已准备场景投递给 UI Runtime；UI 校验 `abiVersion`、基线及已编译注册程序匹配后回传 `DefinitionInstallReceipt`（`runtime: 'ui'`）；仅当回执完全匹配后，`activateDefinitionUpdate` 才推进 `registryRevision` 并原子切换场景，同时撤销受影响元素、后代与关联连线的旧 `elementGeneration`。
3. **显式可控的 UI 可执行程序 ABI**：
   - 实时 UI 命中程序通过 `RuntimeHitDescriptor` 显式声明：`domain: 'ui'`、`inputAbi: 'local-hit.v1'`、`outputAbi: 'boolean.v1'`、`resources: []`、`artifactHash`（64 位 SHA-256）及时间预算 `maxDurationMs ∈ [0.1, 4]`（见 [definition-install.ts](../../packages/core/src/definition-install.ts)、[prepare-ui-hit.ts](../../packages/react-native/src/prepare-ui-hit.ts)、[ui-hit-runtime.ts](../../packages/react-native/src/ui-hit-runtime.ts)）。
   - 普通 JS 闭包、类实例与业务回调在注册/准备阶段即被拒绝；未声明实时程序的扩展默认使用 JS 准备的几何与 hit 描述符在 UI 侧执行，不在 JS stall 时跨回 JS 补算。
4. **信任模型、预算回退与未知类型**：
   - 首版仅支持随 App 编译打包的受信任扩展（不做不可中断任意 JS 沙箱承诺）；针对可捕获绘制/命中异常与实测超预算的实时程序，采用 save/restore/clip 隔离并回退到已准备静态描述符/占位并记录诊断。
   - 较高 `schemaVersion` 热更新在隔离候选中迁移活动文档与 Undo/Redo 栈，迁移失败保持原文档与历史不变；卸载仍被引用的类型自动转为无损 `UnknownElement`，不销毁作者数据，旧程序待全部 active/in-flight 引用退休后释放。

## 3. 候选及排除理由

| 候选方案 | 排除理由 |
|---|---|
| 直接将 `ElementDefinition` 对象通过 Worklets `shareable` 传给 UI | 会隐式捕获业务闭包、类实例或 React 组件引用，在 Release 构建中行为不可预测且无法验证 ABI 与资源边界，违反 §6.3 与 ARC-19。 |
| 允许 JSON 文档携带脚本字符串或运行时 `eval` | 存在严重安全与确定性风险，破坏跨平台可复现性与 Hermes 预编译模型，明确被 §6.4 禁止。 |
| 扩展绕过 Registry 直接操作 Skia `Canvas` 或自建 `NodeWrapper` Store | 破坏单引擎权威、失效传播与统一命中/导出契约，违反 ARC-01、ARC-09。 |
| 在 UI Runtime 对任意第三方回调承诺“超时强行抢占” | JS/Worklet 单线程回调不可抢占，只能做到事前准入校验与事后禁用回退，不得作出虚假安全承诺（§6.4）。 |

## 4. 官方 API 与锁定版本

- **依赖**：`react-native-worklets@0.13.0`（跨 Runtime 可序列化边界 [S11]）、TypeScript 6.0.3、Hermes（RN 0.88.1）。
- **核心与宿主模块**：[packages/core/src/registry.ts](../../packages/core/src/registry.ts)、[packages/core/src/definition-install.ts](../../packages/core/src/definition-install.ts)、[packages/core/src/jsx-runtime.ts](../../packages/core/src/jsx-runtime.ts)、[packages/core/src/extensions.ts](../../packages/core/src/extensions.ts)、[packages/react-native/src/definition-installation.ts](../../packages/react-native/src/definition-installation.ts)、[packages/react-native/src/prepare-ui-hit.ts](../../packages/react-native/src/prepare-ui-hit.ts)、[packages/react-native/src/ui-hit-runtime.ts](../../packages/react-native/src/ui-hit-runtime.ts)。
- **外部验证包**：[packages/example-card/src/index.tsx](../../packages/example-card/src/index.tsx)（仅依赖 `@canvexa/core` 公开入口，零私有导入）。

## 5. 实验输入

- **外部包公共边界测试**：`packages/example-card/test/public-sdk.test.mjs`（构建后离线安装 `.tgz` 包，验证注册、Composite JSX、v1→v2 迁移、未知类型重载、热替换、ABI 拒绝）。
- **双端定义热更新与 ABI 拒绝**：M1 SDK 及独立 Consumer 中注入错误 UI ABI，再热替换较宽卡片定义（宽度 128→180，端口 `204,183`→`256,183`）并切回（[definition-installation.md](../profiles/definition-installation.md)）。
- **UI Worklet 命中程序（JS stall）**：独立 Consumer 中 8 s JS 阻塞期间触发已安装 UI hit worklet、注入运行时异常与超预算回退（[runtime-hit.md](../profiles/runtime-hit.md)）。

## 6. 原始结果与已验证证据

- **定义热更新与 ABI 拒绝（双端 Release 模拟器）**：注入不匹配 UI ABI 时两次拒绝画布像素差均 0，`registryRevision` 保持 2/3；合法回执后卡片扩宽、端口与连线同步更新、扩展区域可命中，切回后与初始画布 0 像素差（[definition-installation.json](../wp/WP03/P0/evidence/definition-installation.json)）。
- **独立 Consumer 外部包（Stage 3A / 4 双端验证）**：`examples/react-native-consumer` 离线 `.tgz` 安装 `@canvexa/*` 与 `@canvexa/example-card`（新增基于 `defineElement` 的 `exampleNoteElement` 与 `engine.use(exampleCardPlugin)`），零私有导入；`tsc --noEmit` 0 错误，iOS（1,500 模块）与 Android（1,499 模块）`expo export` Hermes 打包均通过；`packages/example-card/test` 5 文件 40/40 用例通过。
- **340-Worklet 作用域安全审计（Stage 4）**：全仓库 216 个 `@canvexa/react-native` worklet + 124 个 `apps/benchmark` & `examples/react-native-consumer` worklet 经 `react-native-worklets/plugin` 编译校验，**0 个未绑定全局闭包变量**，并已加入 `apps/benchmark/test/selection-worklets.test.mjs`（17/17）自动化回归。

## 7. 失败模式、退路与当前缺口

- **失败与退路**：任一安装校验失败、ABI 不匹配、迁移报错或安装超时立即丢弃候选并保留上一有效定义或 `UnknownElement`；UI 实时命中抛出异常或超出 `maxDurationMs` 自动禁用实时路径并回退至已准备几何描述。
- **已关闭的代码缺口（Stage 1A / 3A）**：`defineElement()`（含 `capabilities`、`RenderDefinition`、`exportPolicy` 与 `PreparedCostEnvelope` 校验，`packages/core/src/define-element.ts`）、原子 `engine.use(plugin)` / `unuse(name)`（`packages/core/src/plugin.ts`）及 `packages/core/test/public-sdk-apis.test.mjs` 均已落地通过。
- **剩余缺口（真机延后）**：跨 Runtime 卸载屏障、旧资源释放与扩展热更新在双端物理真机 Release 上的最终 REV-05 签收。

## 8. 影响的 Feature / ARC / REV

- **Feature**：`P0-ELEMENT-03`、`P0-CUSTOM-01`、`P0-CUSTOM-02`、`P0-EXTENSION-01`、`P0-DOCUMENT-01`、`P1-CUSTOM-01`、`P1-EXTENSION-01`、`P2-EXTENSION-01`
- **ARC**：`ARC-09`、`ARC-19`、`ARC-20`、`ARC-22`
- **REV**：`REV-05`、`REV-18`

## 9. 回滚或迁移条件

- `PreparedElementDefinition` 的 SHA-256 + ABI 握手与“禁止隐式闭包跨 Runtime”为安全红线，不可放宽。
- 若未来需要引入完整 Canvas Reconciler（替代轻量 Canvas JSX factory）或新增 GPU/UI 可执行程序 ABI，须递增 `PREPARED_DEFINITION_ABI`、通过独立 ADR 冻结新旧兼容迁移策略，并全量重跑独立消费包 Release 的 `REV-05` 与 `REV-18`。
