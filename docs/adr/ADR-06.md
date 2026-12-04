# ADR-06: Document 权威变换、布局拖动策略与历史/导出资源引脚

- **状态**：Accepted（Stage 1A / 1B / 3B / 4 已补齐 Camera-relative floating origin、Native `exportPolicy` / `AssetPinLedger` 联合引脚及双端 Release 模拟器 `±1,000,000` 极值与导出回归；真机导出内存峰值与硬件极值签收延后）
- **日期**：2026-12-03
- **规格依据**：实施与验收规范 v1.1 §4.1–4.5、§8.1–8.4、§13.5、§18.1–18.2
- **工程基线**：`734444b`
- **Owner**：Document, Geometry & I/O Owner
- **关联 Gate**：M1、M2（WP2 / WP8 / WP12 / WP15）、M3（WP12.P1 / WP15.P1）

## 1. 问题与约束

无限画布同时支持自由图形编辑、嵌套容器、自动布局（绝对约束 / Flex / Wrap / Grid）、属性动画、撤销重做与异步位图导出，必须解决四类易引发数据损坏的边界问题：

1. **双份变换权威冲突（ARC-02、ARC-03、§4.1）**：若在 Document 中同时存储 `x/y/rotation/scale/skew`（TRS）与 2D 仿射矩阵，或把自动布局计算结果反写进作者坐标，会导致重挂载（reparent）/分组/解组与带 skew 矩阵产生不可逆精度丢失或循环更新。
2. **布局、动画、手势变换抢占（§4.5、§8.4）**：同一元素同时受父级自动布局、时间线动画与用户拖拽影响时，缺少确定解析顺序会导致跳变或松手后动画悄悄覆盖用户编辑。
3. **高坐标浮点精度退化（§8.1、FUNC-04）**：Document 坐标支持域达 `±1,000,000` 世界单位，而 Skia GPU 管线为 32-bit float；直接将大世界坐标传入 `canvas.translate`/`concat` 在极端坐标与高缩放下会产生明显抖动（> 0.5 dp）。
4. **导出并发编辑与撤销资产悬空（ARC-16、§13.5、REV-19）**：导出等待图片解码期间用户修改或删除元素/资产，或删除后 Undo 恢复已淘汰资产，若缺少冻结快照与统一资源引脚（pin），会导致导出混入新旧版本或 Undo 后资源永久丢失/GPU 纹理无界泄漏。

## 2. 已固定的选择

### 2.1 `TransformData.matrix` 作为唯一作者变换权威

- **数据模型**：Document 中每个 `ElementRecord` 仅保存不可变本地 2D 仿射矩阵 `TransformData.matrix: readonly [a, b, c, d, tx, ty]` 与可选编辑器支点 `pivot?: readonly [number, number]`（不隐式乘入 `matrix`，实现见 [types.ts](../../packages/core/src/types.ts)、[math.ts](../../packages/core/src/math.ts)）。
- **糖参数即时规约**：公开创建/编辑 API（如 `tx.create(type, { x, y, ... })`）与 TRS 编辑器面板仅为操作视图，进入 Command Dispatcher 时立即规约为唯一 `matrix`，不在 Document 保留竞争坐标字段。
- **层级与数值域守卫**：`parentId + order` 为唯一层级权威；重挂载与编组/解组通过矩阵乘逆保持世界变换，禁止用有损 TRS 分解抹去 skew。强制校验有限数值、世界坐标单轴 `|v| ≤ 1,000,000`、矩阵条件数 `≤ 1,000,000`、相机缩放 `1/64 .. 32`；不可逆或超界矩阵整笔拒绝事务（`INVALID_MATRIX`）。
- **Camera-relative Floating Origin（§8.1）**：GPU 渲染与世界变换提交前相对当前相机/视口锚点重定位世界原点，确保 `±1,000,000` 坐标与 `1/64..32` 缩放下 float32 渲染误差 ≤ 0.5 dp（Stage 1B 落地至 `graphite-canvas.tsx` / `sdk-scene-draw.ts`）。

### 2.2 统一变换解析顺序与布局 `offset` 拖动策略

- **列向量解析公式**：`world = parentEffectiveWorld × layoutMatrix × resolvedAuthorMatrix`。其中 `layoutMatrix` 是由 [layout.ts](../../packages/core/src/layout.ts) 基于不可变 Document + `metricsRevision` 派生的布局位置（自由布局为单位矩阵），绝不反写 Document；`resolvedAuthorMatrix` 优先级固定为：**有效手势覆盖值 → 动画采样值 → Document 作者矩阵**。
- **手势打断动画规则**：开始编辑某变换槽立即取消该槽活动动画并捕获当时可见矩阵作为起点；松手提交单一作者矩阵事务；动画不自动在松手后恢复并覆盖新编辑，继续播放必须调用显式恢复策略。
- **首版布局拖动策略 `offset`**：对受自动布局（绝对约束 / Flex / Wrap / Grid）管理的子元素执行常规拖动时，默认改变作者 `TransformData.matrix`（偏移量），保持布局规则与 sibling `order` 不变；“应用布局”或 `reorder` 为独立显式命令/工具，不得偷偷把拖动坐标写成 computed layout。交互期基于冻结的父级/布局基线求解，若外部更改父级/布局/度量则终止预览链并恢复最新权威状态。

### 2.3 History 与 Export 冻结快照及共享资源引脚（Pin）

- **History 数据与资产引脚**：[history.ts](../../packages/core/src/history.ts) 仅持有可序列化作者差量与资产引用，绝不持有 GPU 纹理或 `SkImage`。默认预算 64 条历史与 8,388,608 JSON 字符裁剪目标（保留最新单条例外）。被删除但仍位于 Undo 窗口内的资产通过逻辑引用保留可重建来源（URI/内容标识），按历史裁剪同步释放，避免无界 pin GPU 对象同时保证承诺窗口内 Undo 可完整重建。
- **Export 冻结快照（`ExportSnapshot`）**：[export.ts](../../packages/core/src/export.ts) 与 [sdk-export.ts](../../packages/react-native/src/sdk-export.ts) 在 `capture(engine, options)` 时立即冻结 `(documentGeneration, documentRevision, SceneStamp, registryRevision, 字体/资产清单, 区域/像素尺寸, 策略)`。
  - 后续编辑、资产替换或删除不影响已捕获快照；作业持有快照级资产 pin，经 `CanvasResourceLedger`（`kind: 'export'`）登记，在成功、失败或 `cancel()` 路径必然释放。
  - P0 默认策略 `wait-with-timeout`（默认 5 s、上限 15 s）；仅调用方显式传 `assetPolicy: 'placeholder'` 才输出降级占位并返回降级资产 ID；单次限额 4,096 边长、4,194,304 像素、2,048 节点、32 资产、每实例单作业。
  - 离屏渲染在独立 Worklet Runtime 执行，绝不抢占交互 Surface 的 Graphite recorder；不导出选区框、光标与编辑中间态（除非显式请求会话预览导出）。
  - Native 元素必须显式声明 Skia fallback、专用 export renderer 或结构化 `UNSUPPORTED_EXPORT_ELEMENT` 错误（Stage 1A 补齐）。

## 3. 候选及排除理由

| 候选方案 | 排除理由 |
|---|---|
| Document 同时保存 TRS 与 matrix，或仅存 TRS | 嵌套非均匀缩放 + 旋转/skew 重挂载时 TRS 分解有损，且双字段并存必然产生同步不一致，违反 ARC-02。 |
| 布局引擎计算完坐标直接写回 `ElementRecord.transform` | 违反单向投影（ARC-03），导致布局重算污染 Undo 历史并产生无限脏循环。 |
| 导出期间直接读取实时可变 `engine.document` | 异步等待图片解码期间的编辑/删除会导致导出图像混入不同 revision 的几何与资产，违反 §13.5 与 REV-19。 |
| History 直接 pin `SkImage` / GPU 纹理 | 导致 64 步编辑历史长期锁死大量显存，必然破坏 30 min soak 与峰值预算，违反 ARC-16。 |

## 4. 官方 API 与锁定版本

- **参考算法来源**：Leafer Core `e416702`（`Matrix`/`MatrixHelper`/`Bounds`/`Layouter` 纯数学参考，未直接复制，见 [provenance.md](../provenance.md) 与 [WP00 acceptance.md](../wp/WP00/P0/acceptance.md)）；`react-native-skia@3.13.1` 离屏 Surface/Picture/Image 编码接口。
- **实现模块**：[packages/core/src/math.ts](../../packages/core/src/math.ts)、[packages/core/src/document.ts](../../packages/core/src/document.ts)、[packages/core/src/layout.ts](../../packages/core/src/layout.ts)、[packages/core/src/history.ts](../../packages/core/src/history.ts)、[packages/core/src/export.ts](../../packages/core/src/export.ts)、[packages/core/src/transform-timeline.ts](../../packages/core/src/transform-timeline.ts)、[packages/react-native/src/sdk-export.ts](../../packages/react-native/src/sdk-export.ts)、[packages/react-native/src/resource-ledger.ts](../../packages/react-native/src/resource-ledger.ts)。

## 5. 实验输入

- **Core 属性与矩阵测试**：`packages/core/test/core.test.mjs`（随机树操作重建等价、重挂载保世界矩阵、不可逆/超界矩阵拒绝、布局度量迟到与不反写、历史裁剪）。
- **基础/流式布局拖动**：双端 Release 模拟器验证 `offset` 拖动、父容器尺寸变化、显式“应用布局”、撤销重做与重载（[layout.md](../profiles/layout.md)、[flow-layout.md](../profiles/flow-layout.md)）。
- **导出并发编辑/删除/替换/取消**：双端 Release 模拟器验证区域 PNG（568×440）、等待期资产替换（Revision 1 保持资产 v1、Revision 2 用 v2）、删除期间导出字节与撤销前一致、元素 JPEG（230×152）、显式占位、超时与取消（[export.md](../profiles/export.md)）。

## 6. 原始结果与已验证证据

- **仿射、布局与历史**：`core.test.mjs` 与双端 Release 模拟器验证嵌套重挂载、倾斜/分组/解组无损矩阵、自由/锚点/Flex/Wrap/Grid 布局 `offset` 拖动与历史恢复（[selection-transform.md](../profiles/selection-transform.md)、[layout.md](../profiles/layout.md)、[flow-layout.md](../profiles/flow-layout.md)）。
- **导出冻结与资源隔离**：双端 Release 模拟器验证等待期替换资产仅改变 32,476 像素（Frame 裁剪交集），删除期间 Revision 1 与 3 PNG 字节逐位一致，显式占位返回降级资产 `broken`，且导出后交互画布正常绘制（[export.json](../wp/WP15/P0/evidence/export.json)）。Stage 1A/3B 新增 `exportPolicy`（`skia-fallback` / `export-renderer` / `UNSUPPORTED_EXPORT_ELEMENT`）、`diagnoseExportElements` 与 `AssetPinLedger`（History + Export 共享引脚，取消后归零），通过 `export-policy-and-contracts.test.mjs` 与 `rev-permutations.test.ts`。
- **Floating Origin ±1M（Stage 1B / 3B / 4 双端验证）**：`computeFloatingOrigin` + `relocateStrokePath` 在 float64 中计算相机相对原点（`floating-origin.test.ts` 验证 `±1,000,000` 坐标与 `1/64..32` 缩放下误差 `≤ 0.05 dp`，且文档/场景不可变）；iOS 27.0（`+1M @ 32×` Zoom 50.20×、`-1M @ 32×`、`+1M @ 1/64×`）与 Android API 36（`+1M @ 32×` Zoom 53.98×、`-1M @ 32×`）Release 模拟器均清晰渲染、零抖动零崩溃。

## 7. 失败模式、退路与当前缺口

- **失败与退路**：超数值域/不可逆矩阵直接拒绝事务并返回稳定错误码；导出超像素/节点/资产限额、等待超时或取消均返回结构化错误并释放全部 pin。
- **已关闭的代码与模拟器缺口（Stage 1A / 1B / 3B / 4）**：Camera-relative floating origin、Native 导出策略诊断与 `AssetPinLedger` 联合引脚、并发编辑/取消导出回归（REV-19）及双端模拟器 ±1M 验证均已关闭。
- **剩余缺口（实机延后）**：真机导出峰值内存、极端坐标在物理 GPU 驱动下的实际可读性与长时历史/导出交叉压测。

## 8. 影响的 Feature / ARC / REV

- **Feature**：`P0-SCENE-01`、`P0-LAYOUT-01`、`P0-CAMERA-01`、`P0-EDITOR-01`、`P0-ANIMATION-01`、`P0-DOCUMENT-01`、`P0-IO-01`、`P1-LAYOUT-01`、`P1-EDITOR-01`、`P1-ANIMATION-01`、`P1-DOCUMENT-01`、`P1-IO-01`
- **ARC**：`ARC-02`、`ARC-03`、`ARC-08`、`ARC-16`、`ARC-21`
- **REV**：`REV-19`

## 9. 回滚或迁移条件

- `TransformData.matrix` 唯一权威、单向投影与冻结导出快照为架构红线，不可回退。
- 未来若开放超 4,096 边长的分块导出（tiled export），须通过独立 ADR 冻结滤镜外扩（blur/shadow）接缝验证策略、分块内存预算与取消语义，并回归 `FUNC-13` 与 `REV-19`。
