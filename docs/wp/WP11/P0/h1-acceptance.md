# H1 场景生命周期验收

基线 `970620b4e1efaac0105581208c634fb085bc77b0`。锁文件 SHA-256 `5d25b887ae0b98b6b31f15826e3b410841cddec067b01865ef40d3a06fb08b28`。v1.1 SHA-256 `44302fc5d765698794c1f27b4934a9962f8feb6172430d2db5be1c2c413f526d`。B02 固定 fixture 归档 SHA-256 `8056b96f1ac84a294476e1c0b3fe4d16056f2865b99dd574db5883dea55064e2`。历史基线与本次对照使用同一 Redmi 23049RAD8C、Android 15/API 35、SM7475/Adreno 725、arm64 Release。测试期间 SurfaceFlinger 报告显示周期 8,333,333 ns，设备当前显示档位 120 Hz。[冻结配置](../../WP00/P0/release-profile.md)

同候选的 iOS Release 已构建并通过严格签名校验。可执行文件 SHA-256 `5500f221896c979d88e4c5f057322b512cc83892293681343c4fa64a042f59b7`，`main.jsbundle` SHA-256 `7a25514da2aad57dc193f4cafcd97544a67e8aadbbad437170f3aff1efacffff`，签名 CDHash `63a712f80bffa37720c54536bc4efd503d0d608f`。目标物理机登记为 iPhone 18 Pro／iOS 27.2.1。Mac 能识别配对记录，但 CoreDevice 返回 `unavailable`，安装失败为 CoreDevice 4016。B07 实际呈现和 E12 iOS 为 BLOCKED。

| 实验 | 对应代码及 APK | 四轮静置 Native Heap 净增 | 二十轮静置 Native Heap 净增 |
|---|---|---:|---:|
| E01 基线 | 历史普通 Release，APK `0992fb9db7916634df8e632916f2383bd58781593a7fc2e60236b7856ee2bdc9` | 282,964 KiB | 历史未执行该短循环的二十轮 |
| E02 空投影对照 | 既有单变量诊断 APK `105154adf1de06705ecb35a4a816413ee815c9a26d70aba78e4178c9ae587e95` | 12,134 KiB | 诊断负载仅四轮 |
| E03 轻量初始化、完整对象传输 | `341d64ef7ea522bd8cf18a1bddfd42cd9e04c987`，APK `31203ed2c738b720426fb1cceaae77aab45578085350a8a2bcaebebe3a44d8f2` | 192,795 KiB | 277,833 KiB |
| 紧凑传输隔离验证，资源 Ledger 接入前 | APK `de75f98f6e9cd5d5c45174d2cfdfe6d644f5335c1b6f7bee1e0d8349ce323089` | 33,844 KiB | 36,780 KiB |
| 最终候选，混合负载前暖机 | `a2530e4b9a47fb6bbca0e63f3bd042fc82b6e042`，APK `fc3bd24fec467ab62962f2acfd279af5e9f2eca7e510b65b5b56a9422d080f1a` | 29,458 KiB | 同进程转入混合负载 |
| 最终候选，独立二十轮 | 同一代码及 APK | 33,939 KiB | 40,952 KiB |

各 APK 使用相同的进入、退出、停留和采样口径。完整 B02 保留 10,000 元素、同屏 1,000 图元及 40 条连线，隔离版和最终候选首次挂载的可见画布与 E03 逐像素对照均为 0 差异。第 20 轮静置时，PSS 相对初始状态分别增加 399,816 KiB（E03）、107,928 KiB（紧凑传输隔离验证）和 127,453 KiB（最终候选）。最终候选从第四轮静置到第二十轮静置，Native Heap Alloc 净增 7,013 KiB。E03 在移除初始强持有后仍有大幅增长，进一步压缩对象传输才改变二十轮增长曲线。[同口径曲线](evidence/h1-h2-b02-native-heap.png) · [同区域画面](evidence/h1-h2-b02-canvas-crop.png) · [Android 原始检查点与运行日志](evidence/h1-h2-android-checkpoints.tar.gz)

E01/E02 与分配栈原始证据来自 [上一轮真机复现](../../WP01/P0/production-hardening-diagnostics.md#h1-01-native-heap-增长)。Canvexa 初始化闭包和后续全量对象图都会出现大内存成本。静态 B02 的改善不足以证明混合负载和原生析构通过。应用层 Ledger 尚缺逐录制、GPU 纹理、历史、媒体和 Native Host 的通用记账及回收证明。[资源实现和覆盖](../../../architecture/resource-lifecycle.md)

Android 的 `4c614ef` 独立 B03 四轮初始 40,186 KiB，四轮静置末端 111,912 KiB，Native Heap Alloc 净增 71,726 KiB。最终候选在独立进程以相同口径完成 B03 二十轮。每轮均等待 100 张缩略图就绪，再采挂载和退出检查点。Native Heap Alloc 从 40,189 KiB 增至第四轮静置的 138,631 KiB 和第二十轮的 148,774 KiB，最终净增 108,585 KiB。PSS 从 190,475 增至 457,244 KiB，最终净增 266,769 KiB。过程峰值和回落均已归档，实际物理占用及 B03 退休范围仍待核准。[B03 原始检查点](evidence/h1-h2-android-checkpoints.tar.gz)

独立 Expo 工程从三份本地归档安装并构建 Android Release。受控 CanvasView 在模拟器将 Source 从 `(72,112)` 拖到 `(145,158)`，提交 Revision 2，保存重载保留坐标和 revision。使用同一 SDK 归档的临时探针通过公开 `CanvasView engine={engine}` 在 Android 真机及模拟器分开验证。Revision 1 初始可点选，外部事务移位后旧位置失去命中、新位置能命中 Revision 2，四次同进程卸载重挂后仍能命中。普通归档消费 APK `97727a15cadc92b788e1836905b6ce1a9337f606629e0c3c73f1af24aaaf1efa`，探针 APK `7c88cd4a559119ea3f689b7b1e214ea5a869048956b5c1cdf7062ea539a372e8`。真机与模拟器的状态输出分开归档。[E09 原件](evidence/h1-h2-android-checkpoints.tar.gz) · [复现](h1-h2-reproduction.md#取消与默认-canvasview)

## 验收覆盖

| 实验 | 验证内容和证据 |
|---|---|
| E04 重复全量 | Android B07 强制全量使用两次独立对照，并在混合负载中重复。每一轮检查最后应消账回执及目标版本。[B07](h2-transfer-profile.md) |
| E05 连续稀疏增量 | Android B07 普通恢复和同进程脱压验证。自动化覆盖只能从已确认基线构造 delta 及故障后转全量。 |
| E06 取消未完成交接 | Android 真机在 revision 2 的增量已入队时从 B07 退出，超过原超时窗口后无该场景的最终提交，下一份 B02 保留 10,000 元素并就绪。自动化补验关闭、发送失败后重试和迟到路径。 |
| E07 ACK 丢失和重试 | Android B07 丢 ACK 真机同进程通过 query 对账，自动化验证重复确认只消账一次及查询后仍无确认时的单次全量重发。 |
| E08 Surface 重建 | Android 的 E09 覆盖默认 CanvasView 卸载重挂。B07 在增量入队后进入后台约 11 秒，同一进程返回后完成目标提交、清空应确认回执，窗口读回 scene `1:17`。自动化覆盖旧 scope 的晚到 raster 及退休。GPU 代际切换和实际呈现时刻单独待验。 |
| E09 默认 CanvasView | Android 真机通过独立归档的默认 engine 模式功能回归，四次卸载重挂均为同 PID。iOS 设备连接待恢复。 |
| E10 图像生命周期 | Android B03 固定图像与混合负载两种场景，资源账本对物理分配的覆盖单列。 |

自动化使用最终候选运行 348 项、74 个文件，另有 4 个 Python 采样回归。`pnpm typecheck`、`pnpm lint` 和单文件行数门禁均通过。测试与真机证据分别用于各自验收项。[交接自动化](../../../../apps/benchmark/test/scene-handoff.test.ts) · [资源总账自动化](../../../../packages/react-native/test/resource-ledger.test.mjs)

## E12 Android 混合长稳

`a2530e4` 的同一普通 Release 进程完成 12 轮 B02／B03／B06／B07，PID 和进程起始 tick 始终一致。第四轮 B06 完成时日志环轮转使旧行数游标漏读，保留设备原始完成事件，改用 epoch 游标后继续测试。扣除 146.578 秒回读与复核间歇后，完成负载时长为 30 分 7.853 秒。最终再静置约 10 秒，暖态起点至最终样本的设备时钟差为 32 分 45.596 秒。原始包保留逐负载检查点、回读间歇和回执。[原始检查点](evidence/h1-h2-android-checkpoints.tar.gz) · [同口径复现](h1-h2-reproduction.md)

| 指标（KiB） | 暖态开始 | 过程最高检查点 | 最终静置 | 最终净增 |
|---|---:|---:|---:|---:|
| Native Heap Alloc | 69,599 | 273,198 | 92,122 | 22,523 |
| Native Heap Size | 82,000 | 293,524 | 135,116 | 53,116 |
| Native Heap Free | 7,999 | 37,812 | 37,435 | 29,436 |
| Total PSS | 294,832 | 698,093 | 418,504 | 123,672 |
| Total RSS | 453,964 | 859,296 | 579,852 | 125,888 |
| Graphics | 81,368 | 88,036 | 71,376 | −9,992 |
| Native SwapPss | 29 | 29 | 29 | 0 |
| Total SwapPss | 45 | 45 | 45 | 0 |

**Android E12 为 FAIL。** 该进程的 PSS 暖态 10% 小于 32 MiB，采用冻结门槛 32,768 KiB。最终 Native Heap Alloc 的净增低于该值，PSS 净增约 121 MiB。`meminfo` 的 `Unknown` PSS 从 79,151 增至 158,459 KiB，单这一项贡献了 79,308 KiB。该分类无法提供原生 owner 或精确 GPU 归属。同一负载下的 B07 持续提交目标版本，12 个结束样本的 Ledger 都为 204 个对象，其中 104 个大小未知，已估字节为 14,745,600。iOS E12 为 BLOCKED。H1-02 与 H3 正式迁移门槛尚未关闭。[冻结阈值](../../WP00/P0/release-profile.md) · [资源生命周期](../../../architecture/resource-lifecycle.md)

## 原生栈覆盖

最终代码的 profileable Release 使用 150 秒采集配置。Android 在同一进程完成四轮静态 B02，Native Heap Alloc 从 40,180 增至 69,648 KiB。首个候选 trace 已返回原件，但 SQL 查不到 `heap_profile_allocation` 行，无法为该轮划定堆采样覆盖或计算 Worklets、Hermes、Skia 的变化。静态 B02 进程账与历史 overrun 的分配栈分别使用。混合测试的 `Unknown` PSS 也不能从此 trace 归因。[候选原始 trace 与检查点](evidence/h1-h2-android-checkpoints.tar.gz) · [历史采样范围](../../WP01/P0/production-hardening-diagnostics.md#h1-01-native-heap-增长)

B03 候选的冷启剖析在创建进程前启动 `heapprofd`，其余配置仍使用 256 KiB 采样和 64 MiB 缓冲。结果包含 92 条分配记录，唯一 dump 的设备时刻为 8,389,895 ms，四轮循环的第一个菜单检查点为 8,391,111 ms。采样过早断开，统计显示 `heapprofd_client_disconnected=1`、`heapprofd_client_error=2`。9,650,464 字节为启动阶段的采样估计。它未覆盖 B03 挂载、退出或最后静置，不能用于归属图片增长。[采样配置、trace 与检查点](evidence/h1-h2-android-checkpoints.tar.gz)

降低采样频率至 1 MiB 并改为非阻塞后，再运行同一 B03 三轮。唯一 dump 在 8,652,237 ms，首个菜单检查点在 8,653,819 ms。40 条记录估计 12,582,912 字节，`heapprofd_buffer_overran=1`、`heapprofd_client_error=1`，覆盖仍结束于挂载前。三次候选采集均缺少 B03 的分配至退休样本，现有栈保留用于复核采集器证据覆盖。[原始 trace 与 SQL 输出](evidence/h1-h2-android-checkpoints.tar.gz)

## 专项判定

| 专项 | 状态 | 依据 |
|---|---|---|
| H1-01A | BLOCKED | 已定位原 B02 的 Worklets 序列化栈和 Canvexa 初始化持有路径。B03 及混合负载的原生析构和 `Unknown` PSS 归属还缺覆盖。 |
| H1-01B | BLOCKED | Android B02 完整画面的四轮和二十轮子项为 PASS，Android 默认 CanvasView 功能回归已完成。图片增长的释放责任与部分代际路径尚待闭环。 |
| H1-02 | FAIL | Android E12 最终 PSS 净增超阈值，iOS E12 为 BLOCKED。底层资源与跨 Runtime 的精确账本仍需接线。 |

证据归档 SHA-256 `dfbd5324d59a1fd13623c54a4f8398760108e7c753e55f8fe58d46441fb3b97a`。[Android 原始检查点、交接日志和分配 trace](evidence/h1-h2-android-checkpoints.tar.gz)

## 复现

按 [原始 Android Release 复现命令](../../WP01/P0/production-hardening-diagnostics.md#复现命令) 对各 APK 执行独立同进程测试。首次在正常菜单采 `before`，每次进入确认 fixture 和画布就绪后停留约 3 秒采 `mounted-N`，退出通过 Benchmark 的 Back 并等待约 5.5 秒后采 `retired-N`。第四轮和第二十轮额外静置至少 10 秒采 `quiescent-after-4` 和 `quiescent`。B03 以 100 张缩略图就绪为进入完成条件。菜单、场景活动和测量均记同一 PID 与 `/proc` 起始时钟。

E03 和紧凑传输隔离验证均用普通 Release。用于本轮的相关宿主、文档、图片质量及阈值与对应基线一致。Linux 命令 `dumpsys meminfo` 的 Native Heap Alloc、Free、Size、PSS、RSS、Graphics、SwapPss 各自归档，JS Heap 和 GPU 实际字节目前没有足够原始采样。
