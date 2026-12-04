# Canvexa 文档中心

本目录维护 Canvexa（RN Infinite Canvas Engine · Skia V3，实施规范 v1.1 SHA-256 `44302fc5d765698794c1f27b4934a9962f8feb6172430d2db5be1c2c413f526d`）的架构决策、发布清单、功能对标、工作包证据与特性验证记录。

- **当前工程基线（2026-12-04）**：Stage 1–4 架构收敛、全部 P0/P1 代码缺口、93 文件 / 426 项 Vitest 用例、4 项 Python 测试、340-worklet Babel 作用域零未绑定全局审计、独立 Consumer 双端 `.tgz` Expo Hermes 打包，以及 iOS 27.0 / Android API 36 Release 模拟器回归已全部闭环。
- **诚实发布口径（§2.2 / ARC-22）**：物理真机专属门槛（真机因果延迟、`heapprofd` 与 30 min E12 重测、B10 5× 硬件冷启、B05 逐帧与物理 IME、真机读屏/外设/驱动丢失及 WP17 传递许可签收）显式延后，因此 M0–M3 总体 Gate 均保持 `BLOCKED`（0 `PASS`）。

## 核心治理与发布追踪

| 文档 | 用途 |
|---|---|
| [功能对标矩阵](feature-parity-matrix.md) | 全量 **61 项稳定 Feature ID**（P0 27 / P1 18 / P2 16）的上游映射、模块落点、证据与状态总表 |
| [Leafer / xyflow 能力审计](releases/leafer-xyflow-audit.md) | 按 P0 FUNC-01–15 与全部 18 项 P1 逐项对照 Leafer 与 xyflow / React Flow 的能力与差距 |
| [P0 Release Manifest](releases/p0.md) | 首版（M2 / WP17.P0）27 项能力清单与 Gate 状态 |
| [P1 Release Manifest](releases/p1.md) | 完整编辑创作版（M3 / WP17.P1）18 项能力清单与 Gate 状态 |
| [P2 扩展准入索引](releases/p2.md) | M4 独立扩展（4 项已归档 `SPECIFIED` 提案 + 12 项规划项） |
| [Review 追踪 (R01–R12)](review-traceability.md) | 规范 R01–R12 与 REV-01–20 退出用例的闭环进度与真机缺口 |
| [架构收敛与生产强化](releases/architecture-hardening.md) | H0–H5 三层调度、`CanvasView` 收敛、GPU/资源总账与真机长稳证据汇总 |
| [构建与设备兼容矩阵](compatibility-matrix.md) | 锁定工具链、依赖补丁、双端支持域与已验证范围 |
| [资源与上游来源](provenance.md) | 字体/资产 SHA-256、上游固定提交与源码复用边界 |

## 架构设计与决策记录

### 核心架构契约 (`docs/architecture/`)

| 文档 | 内容 |
|---|---|
| [Canvas Runtime 架构与公开接口](architecture/canvas-runtime.md) | `CanvasEngine`、`CanvasRuntime`、`CanvasProvider`、9 个 §13.1 Hooks 与 `<CanvasView engine={engine}>` 的运行时职责与迁移状态 |
| [跨 Runtime 场景交接](architecture/scene-handoff.md) | RN → UI Worklet 场景传输编码、有界队列、稀疏增量、ACK 消账与恢复协议 |
| [画布资源持有与退休](architecture/resource-lifecycle.md) | 10 桶 `CanvasResourceLedger`、`AssetPinLedger` 与跨 Runtime / GPU 退休契约 |

### 架构决策记录 (`docs/adr/`)

| ADR | 主题 |
|---|---|
| [ADR-01](adr/ADR-01.md) | Skia V3 唯一渲染宿主（`SkiaGraphiteView`）与 Producer 选择 |
| [ADR-02](adr/ADR-02.md) | 版本失效域与连续交互原子消账协议 |
| [ADR-03](adr/ADR-03.md) | Registry 编译安装、执行域边界与第三方扩展安全 |
| [ADR-04](adr/ADR-04.md) | `NativeInputAdapter` 物理接线与受限原位编辑支持域 |
| [ADR-05](adr/ADR-05.md) | 呈现观测方法、质量包络与资源预算冻结 |
| [ADR-06](adr/ADR-06.md) | Document 权威变换、布局拖动策略与历史/导出资源引脚 |
| [ADR-07](adr/ADR-07.md) | P0/P1 发布范围划分、支持边界与兼容矩阵 |
| [ADR-08](adr/ADR-08.md) | 公共 SDK 架构收敛（`CanvasView` + `CanvasProvider` + 9 Hooks + 统一 Runtime） |

## 工作包证据与独立提案 (`docs/wp/`)

- **WP00（审计与发布配置）**：[上游源码审计](wp/WP00/P0/acceptance.md) · [设备、负载与冻结预算](wp/WP00/P0/release-profile.md)
- **WP01（宿主准入与测量覆盖）**：[M0 验收记录](wp/WP01/P0/acceptance.md) · [MeasurementCoverage](wp/WP01/P0/measurement-coverage.md) · [生产强化基线诊断](wp/WP01/P0/production-hardening-diagnostics.md) · [M0 复现步骤](wp/WP01/P0/reproduction.md)
- **WP11（资源长稳与传输性能）**：[H1 验收与长稳数据](wp/WP11/P0/h1-acceptance.md) · [H2 传输分段验证](wp/WP11/P0/h2-transfer-profile.md) · [H1 引用审计](wp/WP11/P0/h1-reference-audit.md) · [H1–H2 复现步骤](wp/WP11/P0/h1-h2-reproduction.md)
- **P2 独立架构提案（`SPECIFIED`）**：[协同编辑 (WP02)](wp/WP02/P2/collaboration.md) · [多视口与相机联动 (WP06)](wp/WP06/P2/multi-viewport.md) · [任意原生合成 (WP07)](wp/WP07/P2/native-composition.md) · [超大文档流式加载 (WP11)](wp/WP11/P2/streamed-documents.md)

## 特性与基准验证档案 (`docs/profiles/`)

64 份按主题分类的特性验证、回归与基准测试档案见 [Profiles 分类索引](profiles/README.md)。

## 计划台账与历史归档

- **活跃实施台账**：[里程碑实施计划](../.planning/canvexa-milestones/task_plan.md) · [H0–H5 专项强化台账](../.planning/canvexa-milestones/hardening.md)
- **历史归档**：[M0–P1 逐轮迭代验证日志归档](archive/milestone-log-m0-p1.md)（自 `95c5269` 至 Stage 1–4 之前的逐轮构建与双端模拟器验证记录）
