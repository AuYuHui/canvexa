# H2-03 完整场景传输分段记录

Baseline `970620b4e1efaac0105581208c634fb085bc77b0`，包含 `3efac1b6` 的 SDK 行为。完整候选 `4c614efc55de095e22d9e273b285ed7a1d6b9d6d` 在 Android arm64 Release 真机上采集。APK SHA-256 `3aa2d5e4d43c48e63ba114ebc0880c30f6367b2599c66f22f7de4f1e39df06ee`。设备为 Redmi 23049RAD8C、Android 15/API 35、SM7475/Adreno 725。同一个 10,000 元素、100 缩略图、16 MiB 图片额度的 B07 Raster pressure，未改冻结阈值。[固定负载](../../../profiles/projection-pressure.md)

## 方案和观测

最小 E03 通过轻量初始值及一次性投递一份完整 JS 对象复测。Android 前四轮 Native Heap 已分配净增仍为 192,795 KiB，第 20 轮静置后净增为 277,833 KiB。这个结果定位出后续完整对象图跨 Runtime 还有独立的测量成本。下一候选只改完整投影编解码，使用字符串和去重句柄表。测试保留可见画面、版本、正常拓扑和队列。此后接入应用层 Ledger，单独保存该版本的真机 B07 数据。[内存对照](h1-acceptance.md) · [传输契约](../../../architecture/scene-handoff.md)

场景按一个准备单元原子激活。按节点分块、常驻资源表复用和 TypedArray 几何布局均尚未纳入这份生产候选。全量编码没有承诺更小的字节总数，优化目标是减少 Worklets 深层对象物化与重复包装。

### `4c614ef` 单轮真机初测

| 阶段 | 普通增量 | 强制全量恢复 | 丢 ACK |
|---|---:|---:|---:|
| 解除压力到 Graphite 提交 | 284.42 ms | 1,034.86 ms | 332.28 ms |
| RN 场景准备 | 176.10 ms | 167.11 ms | 192.25 ms |
| 完整投影编码 | — | 283.81 ms | — |
| Worklets 参数序列化 | 35.88 ms | 38.74 ms | 35.24 ms |
| 参数排队、跨 Runtime 投递及物化合计 | 11 ms | 145 ms | 13 ms |
| UI 候选解码／增量应用 | 0.46 ms | 311.13 ms | 0.43 ms |
| UI 完整候选初步版本校验 | — | 0.003 ms | — |
| UI 安装与激活 | 0.04 ms | 0.09 ms | 0.04 ms |
| Graphite begin + draw + finish | 7.47 ms | 59.22 ms | 7.31 ms |
| Graphite submit 调用 | 0.05 ms | 0.05 ms | 0.04 ms |
| 提交后独立窗口读回 | 1:17 | 1:33 | 1:49 |

完整场景的原传输体量约 11,421,999 字节、9,810 处 handle。候选整包的 UTF-16 与句柄占位估算为 12,424,360 字节，句柄表有 293 项。分段日志与单调计时测量区域不同，不能直接把所有数字相加。高水位排队包含故意暂停的场景，Native Worklets dispatch 与物化尚缺独立时钟点。旧同 fixture 的全量恢复释放压力至提交 2,423 ms，普通／缺 ACK 分别约 390／388 ms。[旧原始记录](../../WP01/P0/evidence/architecture-hardening-resources.json)

三轮分别消费连续 8 个作者回执、保留全部 16 次事务。ACK 丢失的轮次通过 query 取回应用记录。窗口读回验证对应 scene stamp 的缓冲内容。首个有效 compositor present 仍缺逐帧关联，不能从截图或 Graphite submit 推算。全量样本超过 1,000 ms，`4c614ef` 这轮 H2-03 判为 FAIL。

## 复现

打开 Release 的 **B07 Raster pressure**，等待 **100 ready · 0 loading · 0 unavailable**。依次执行 **Run projection burst**、**Test expired delta**、**Test missing ACK**。每轮等待目标场景的 `submitted` 与最终 `ui-applied` 再启动下一轮。需要窗口证据时按 **Sample window scene**，记录返回 stamp，并与当轮版本关联。

```sh
adb -s "$CANVEXA_ANDROID" shell 'logcat -d --pid "$(pidof dev.canvexa.benchmark)" -v epoch -s ReactNativeJS:I' \
  | rg 'Canvexa (B07|scene|probe|presentation)'
```

第二轮候选 `a2530e4b9a47fb6bbca0e63f3bd042fc82b6e042` 去掉 UI 解码内对普通标量的递归调用，并复用完整包的已有计量。确认指标使用相同 Release、场景和阈值。

### `a2530e4` Android Release 两轮复测

APK SHA-256 `fc3bd24fec467ab62962f2acfd279af5e9f2eca7e510b65b5b56a9422d080f1a`。锁文件 SHA-256 `5d25b887ae0b98b6b31f15826e3b410841cddec067b01865ef40d3a06fb08b28`。两轮完整恢复的 B07 负载、测试控制、时钟与初测一致。[原始 Android 日志与检查点](evidence/h1-h2-android-checkpoints.tar.gz)

| 指标 | 第一轮 | 第二轮 |
|---|---:|---:|
| 普通增量，解除压力到提交 | 278.74 ms | 332.97 ms |
| 全量，解除压力到提交 | 772.22 ms | 830.14 ms |
| 丢 ACK 后恢复，解除压力到提交 | 313.56 ms | 300.67 ms |
| 全量 RN 准备 | 167.11 ms | 201.95 ms |
| 全量投影编码 | 285.78 ms | 310.13 ms |
| 全量 Worklets 序列化 | 38.66 ms | 39.29 ms |
| 全量参数排队、投递及 native materialize 合计 | 3 ms | 4 ms |
| 全量 UI 解码 | 190.76 ms | 192.77 ms |
| 全量 UI 初步版本校验 | 0.002 ms | 0.003 ms |
| 全量 UI 安装与激活 | 0.093 ms | 0.099 ms |
| 全量 Graphite begin + draw + finish | 59.07 ms | 51.56 ms |
| 全量 Graphite submit 调用 | 0.036 ms | 0.032 ms |
| 全量 prepare 至 UI apply | 523 ms | 553 ms |

六次原有命令顺序及最终内容版本保留。窗口分别读回 `1:17`、`1:33`、`1:49`、`1:65`、`1:81`、`1:97`，每次消费 8 个回执且剩余为零。两次 Android 独立全量样本满足 1 秒**提交诊断**门槛。App 层 RN 编码仍占全量主要成本，样本缺少 native 侧单独的反序列化时钟。

同一候选在 Android 的 12 轮混合长稳中，普通增量、强制全量和丢 ACK 各作四轮。普通从解除压力到提交为 292.28–359.71 ms，四个全量样本为 798.45–829.88 ms，丢 ACK 为 349.79–372.92 ms。每轮最终消费 8 条应消账回执，余数为 0。Android 全量提交子项为 PASS。首个有效实际呈现仍缺逐帧关联，同一 iOS Release 在目标设备上尚无法启动，H2-03 总体保持 BLOCKED。[Android 原始日志](evidence/h1-h2-android-checkpoints.tar.gz) · [E12](h1-acceptance.md#e12-android-混合长稳)

### 2026-12-04 H2-04 / H2-05 双端物理真机复测（静态合批加固 + `worklets@0.14.1`）

本轮修复静态合批阴影/模糊/外描边越界裁剪、跨网格拖拽脏桶失效、`applyCanvasSceneDelta` 错用新 `batchId` 索引旧桶及容器隔离/遮罩差异判定，并在双端物理真机完成复测（[原始汇总](evidence/h1-h2-patch-audit-evidence.json)）：

| 平台与负载 | 观测口径 | 实测结果 | 判定 |
|---|---|---|---|
| **Android B07 压力与全量恢复**（Redmi `23049RAD8C`） | 10,000 元素 + 100 缩略图 + `Test expired delta` | `loadMs = 661.98 ms`，`peakRaster = 14.75 MiB ≤ 16 MiB`，`encodedPeak = 97,375 B`，`timeouts = 0`；**过期增量全量恢复 `afterReleaseMs = 333.43 ms ≤ 1,000 ms`**（较 `a2530e4` `772–830 ms` 提速 >2×），`sequences = [1..8]`、`stillPending = 0`、`serializedScene.live = 0` | Android 全量恢复 `PASS` |
| **Android B02 / B06**（Redmi `23049RAD8C`，120 Hz） | SurfaceFlinger `FrameTimeline`（5s–25s 暖态） | **B02**（`n = 2,290`，`jankSlices = 0`）：`p50 = 8.409 / p95 = 8.436 / p99 = 16.823 / max = 25.247 ms`（`>10ms` 3.32%，`>18ms` 0.52%）；**B06**（`n = 2,378`，`jankSlices = 0`）：`p50 = 8.409 / p95 = 8.425 / p99 = 8.439 / max = 8.553 ms`（`0.00% miss`） | 120 Hz 帧间隔 `PASS` |
| **iPhone 18 Pro B02 / B06 / B10 / B05**（iOS 27.2.1，120 Hz） | Metal `MTLDrawable.presentedTime` + 纹理回读 | **B02 5×**（`pending=2`）：每轮均 `p50 = 8.335 / p95 = 8.340–8.341 / p99 = 8.342 / max = 12.502 ms / over25Ms = 0`；**B06 3×**（`pending=2` 与 `pending=1`）：均 `p95 = 8.340–8.341 / max = 8.342 ms`；**B10 5×**：冷启 `488.25–511.08 ms`、首次效果 `77.90–92.62 ms`；**B05 9 事件交接**：`dpError = 0.1458 dp ≤ 0.5 dp`、`editorRetired = true` | 120 Hz 锁稳与交接 `PASS` |

尚缺：物理触控输入至有效画面呈现的端到端因果关联、60 Hz / 边界机型覆盖与真实驱动 `gpu.lost` 恢复，因此 H2 完整发布门槛保持 `BLOCKED`。
