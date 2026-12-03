# H0–H2 真机诊断

基线 `3efac1b67e2c0c8e0e9234242838ea2b1e9b2e25`。当前候选为本诊断记录、采集与分析工具所在提交。Android arm64 Release 基线 APK `0992fb9db7916634df8e632916f2383bd58781593a7fc2e60236b7856ee2bdc9`。同一 Redmi 23049RAD8C、Android 15/API 35、SM7475/Adreno 725。设备 `perfetto` 为 v46.0，主机 Trace Processor 为 v59.1-1e9c61e98，`/proc` start tick 与 PID 联合作为进程身份。冻结 fixture、预算和支持范围见 [WP00](../../WP00/P0/release-profile.md)。[专项台账](../../../../.planning/canvexa-milestones/hardening.md)

## H1-01 Native Heap 增长

### 可重复现象

保持 Benchmark 前台，从默认 Graphite 菜单进入 B02，等待 `Run 25 s pan and zoom` 和 `sdk-stage` 出现。静置约 3 秒后采样，通过 `Back` 回菜单，静置约 5.5 秒后再次采样。重复四次，全程检查同一进程和 APK 摘要。空闲对照用同一正式 Release 保持在菜单约 33 秒。B02 四轮没有播放回放、解码图片或注入 GPU 故障。

| 构建及场景 | 初始 Native Heap Alloc | 退出后逐轮 Native Heap Alloc | 此后静置 |
|---|---:|---|---:|
| 基线 Release，菜单空闲 | 41,219 KiB | 五次菜单样本 41,219 / 39,257 / 39,258 / 39,258 / 39,258 KiB | 39,258 KiB |
| 基线 Release，B02 | 39,395 KiB | 130,953 / 218,736 / 299,514 / 323,075 KiB | 322,359 KiB |
| 与基线 bundle 和 ELF 一致的 profileable Release，B02 | 39,485 KiB | 130,789 / 218,635 / 299,318 / 322,903 KiB | 322,300 KiB |
| Release 诊断对照，B02 省略初始 UI 投影传输 | 39,648 KiB | 44,741 / 46,031 / 51,068 / 52,507 KiB | 51,782 KiB |

`Alloc` 是 `dumpsys meminfo` 的 Native Heap 明细列。PSS、RSS、SwapPss、图形分类和分配器保留页分别保存在原始检查点，不能用来替换 `Alloc`。静置期间进程 Native Heap Alloc 仍有约 276 MiB 净增量，可以排除仅 PSS 分类变化造成的假增长。[同进程原始检查点](evidence/h1-android-native-heap-checkpoints.tar.gz)

### 分配栈与跨 Runtime 引用

`profileable` Release APK SHA-256 为 `15ea7553599ce9d62e13fafb0b9f60ccab5b3f2394b5c3df9bdd06f76cd9586c`。逐 ZIP 条目比对仅 `AndroidManifest.xml` 不同。三次 `heapprofd` 均发生共享缓冲区 overrun。第三次在第一次挂载完成前已经记录了 73,488,624 字节的 malloc 减 free 采样估计。按离分配点最近的应用 ELF 归类，`libworklets.so` 52,428,800 字节，`libhermesvm.so` 18,176,240 字节，`librnskia.so` 1,048,576 字节。最大单条调用路径估计 10,747,904 字节，包含 `worklets::SerializableObject` 构造和 `JSIWorkletsModuleProxy::toOptimizedObject`。后续轮次不在该分配 trace 的覆盖范围内。采样估计和进程 Alloc 是不同口径。[第三轮原始 trace](evidence/h1-android-native-heap.pftrace) · [原生采样配置](../../../../apps/benchmark/tools/android-native-heap.pbtxt) · [Perfetto Native Heap](https://perfetto.dev/docs/data-sources/native-heap-profiler)

基线将全量 prepared scene 传入 `useSharedValue(initialInteractionState(initial))`。锁定 Reanimated 的 `makeMutable` 把初值用于 `createShareable`，guest decorator 的闭包也捕获初值。Worklets 对这两个入口做序列化，native `Shareable` 在 host 初始化后释放 `initial_`，其寿命内仍持有 `decorateGuest_`。Benchmark 退出时清空当前 UI State 和交接槽，现有逻辑无法证明 guest decorator 和相应序列化图已退休。这条静态生命周期与栈位置一致。跨 Runtime 的对象销毁时点和完整资源总账仍待跟踪。[Benchmark 初始状态和释放](../../../../apps/benchmark/src/sdk-interaction.ts) · [资源规格 §11.6 的现有观测](../../../releases/architecture-hardening.md#gpu-生命周期与资源计量)

单变量对照保留 10,000 元素的 RN Document 和 Scene 准备、正常 Benchmark 导航及 Graphite 宿主，仅令初始 UI State 携带空投影。四轮后静置的 Native Heap Alloc 净增为 12,134 KiB，基线为 282,964 KiB，相差约 96%。正常基线首次进入曾额外等待约 47 秒，两组采用相同检查点和挂载后的停留时间。该对照和原生栈共同定位到初始全量投影的跨 Runtime 序列化及保留路径。空投影降低了宿主实际绘制内容，因而该构建只用于判别原因。H1-01 生产回归仍为 FAIL，精确退休责任、保留正常首帧的修复、B03/B07 和双端长稳待验。

生产验证的下一步是让跨 Runtime 初始引用只持有小句柄，将完整投影作为有界、可取消、一次性交接，在目标单元完整时才激活首帧。先跟踪已分配、安装、取消、释放和迟到事件，并证明同一场景版本的准备与实际可见，再复跑同 PID 对照和冻结的冷态、长稳门槛。H3 的默认 CanvasView 也把全量初值给 `useSharedValue`，需使用同一契约和独立消费用例复验。[SDK 默认入口](../../../../packages/react-native/src/canvas-view.tsx)

| 原始证据 | SHA-256 |
|---|---|
| 同进程检查点归档 | `8b7cce8daf4c6e2ad3a73412066a21f6ef3786df5ba910c6933f55cab3aac482` |
| 4 KiB，overrun，首轮准备早期 | `6509f29b971275edcfde71f5c24aa9883a3cc3a2ccf3f9a6e04b6b612ea4e8a4` |
| 64 KiB，overrun，首轮准备早期 | `7a7b75167489db3e279551a2fabb9d5cff298798a9e24a67828f03bef626de81` |
| 256 KiB，overrun，覆盖首轮大部分分配 | `64c0d9b5bc98c3dd3f75586bedffea52b0539bb3257db95bc1c5dd4dd164233a` |

前两份分配 trace 保存在本轮本机采集目录；归档包含两个试验的 `dumpsys meminfo` 原件及检查点。第三份分配 trace 随诊断记录入库。[检查点归档](evidence/h1-android-native-heap-checkpoints.tar.gz) · [入库分配 trace](evidence/h1-android-native-heap.pftrace)

### 复现命令

按 [WP01 Android Release 构建](reproduction.md) 准备基线 APK，保存其摘要。复现不清除应用数据。基线测量在正常 Release 上进行。诊断使用生成的 `android/app/src/release/AndroidManifest.xml` 临时 overlay，向 `<application>` 加入 `<profileable android:shell="true" />`。分别构建并保存 APK，确认 bundle、ELF 等 ZIP 条目摘要一致，恢复生成工程后将正式 APK 装回手机。

```sh
adb -s "$CANVEXA_ANDROID" install "$CANVEXA_BASE_APK"
python3 apps/benchmark/tools/record-android-native-heap.py \
  --device "$CANVEXA_ANDROID" --apk "$CANVEXA_BASE_APK" \
  --output "$CANVEXA_HEAP_OUT/idle" --phase idle --count 5 --interval 8
```

用同一个 `--output` 目录保存 B02 的 `before`、各轮 `mounted-N`、`retired-N` 和最终 `quiescent`，每个检查点执行以下命令。每轮按上方菜单步骤进入和退出，静置末次回菜单后至少 10 秒采最终样本。profileable 轮将 `--apk` 指向对应诊断构建，采用独立输出目录。

```sh
python3 apps/benchmark/tools/record-android-native-heap.py \
  --device "$CANVEXA_ANDROID" --apk "$CANVEXA_BASE_APK" \
  --output "$CANVEXA_HEAP_OUT/b02" --phase "$CANVEXA_HEAP_PHASE"
```

单变量对照在基线的临时构建中将 `sdk-interaction.ts` 的初始 `state` 替换为下列定义，其他逻辑和 fixture 保持同一基线，构建后恢复该文件。对照 APK SHA-256 为 `105154adf1de06705ecb35a4a816413ee815c9a26d70aba78e4178c9ae587e95`。对照只运行上方的 B02 生命周期步骤。最后已装回并核对正式基线 APK。

```ts
const state = useSharedValue(initialInteractionState({
  stamp: initial.stamp, nodes: [], reconnectPorts: [], hasVisualRegions: false,
}));
```

装好 profileable APK 并回到菜单后执行 Perfetto。录制期间执行同一 B02 循环，最长 150 秒，完成后拉取 trace。诊断配置允许采样端等待，因此用作分配溯源。第一次用 4 KiB/8 MiB，第二次用 64 KiB/32 MiB，第三次使用仓库配置 256 KiB/64 MiB 并允许有限等待。每次检查 trace stats 才解释栈覆盖。[配置字段](https://perfetto.dev/docs/reference/trace-config-proto)

```sh
adb -s "$CANVEXA_ANDROID" shell perfetto --background-wait --txt -c - \
  -o /data/misc/perfetto-traces/canvexa-h1-b02.pftrace < apps/benchmark/tools/android-native-heap.pbtxt
adb -s "$CANVEXA_ANDROID" pull /data/misc/perfetto-traces/canvexa-h1-b02.pftrace "$CANVEXA_HEAP_OUT"
trace_processor bundle --no-auto-symbol-paths --no-auto-proguard-maps \
  --symbol-paths "$CANVEXA_UNSTRIPPED_ARM64_LIBS" "$CANVEXA_HEAP_OUT/canvexa-h1-b02.pftrace" "$CANVEXA_HEAP_OUT/h1-symbolized.tar"
trace_processor query -f apps/benchmark/tools/android-native-heap-stacks.sql "$CANVEXA_HEAP_OUT/h1-symbolized.tar"
```

## H2 B02 帧间隔与 B07 恢复

基线 Android 的三个 B02 运行中，1,200 左右窗口呈现／轮，约 83–86% 的间隔接近两个实测设备显示周期，74–93 个间隔约三个周期。FrameTimeline 给出 564／601／606 个 `App Deadline Missed`，三个运行共 6 个 `SurfaceFlinger Scheduling`。B06 五轮约 2,394 次窗口呈现／轮，间隔均接近一个周期。后两轮全部被标为 `Buffer Stuffing`。这些统计说明窗口交付和合成分类确有区别，尚无法定位到具体 CPU/GPU 阶段或认定连续有效内容达标。iPhone 现有 B02 drawable P95 仍为 25.004 ms。正式诊断仍需把实际 present 和 input sequence、SceneStamp、Surface/GPU generation、L2 工作量对齐。[窗口与 drawable 原始序列](evidence/architecture-hardening-presentations.jsonl.gz) · [Android FrameTimeline](https://perfetto.dev/docs/data-sources/frametimeline)

```sh
python3 apps/benchmark/tools/summarize-android-vector-frames.py \
  docs/wp/WP01/P0/evidence/architecture-hardening-presentations.jsonl.gz --display-hz 120
```

B07 刻意走全量补发的既有真机样本估计 11,421,991 字节、9,810 个 handle，RN 准备约 221 ms，prepare 到 UI apply 约 2,102 ms，解除压力到提交约 2,423 ms。新鲜增量对照 prepare 到 apply 约 85–88 ms，解除压力至提交约 388–390 ms。全量处理的大部分诊断延迟发生在提交前，后续分析应拆开序列化、排队、UI 安装及候选闭包验证。两条路径仍需测目标内容实际可见。B02 和 B07 保留 FAIL，尚无候选优化数据。[B07 原始事件](evidence/architecture-hardening-resources.json)

## 自动回归

```sh
python3 -B -m unittest discover -s apps/benchmark/tools -p 'test_hardening_capture.py' -v
pnpm lint
git diff --check
```

回归覆盖 Native Heap 详细值、同 PID 复用拒绝、帧重复 token 拒绝及帧分类与间隔分开计数。资源生命周期修复的自动化用例仍待候选实现。
