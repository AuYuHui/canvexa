# H1–H2 复现与采集

先按 [WP01 Release 构建](../../WP01/P0/reproduction.md) 构建候选，记录提交、锁文件、APK SHA-256 和物理设备。诊断工作围绕 Android arm64 APK 及签名 iOS Release，同一平台的各对照保持 fixtures、渲染质量和预算。

## Android 同进程四轮和二十轮

1. 打开正式 Release 的 Graphite 菜单。采集 `before`。进入 **B02 Standard**，确认 `sdk-stage` 和 **Run 25 s pan and zoom**。该短循环保持静态，B03 改用 **B03 Images** 并等待 **Sample 8 s** 启用。
2. 每次场景就绪后约 3 秒采 `mounted-N`。从工作区菜单内的 **Back** 退出，不结束应用。退出后约 5.5 秒采 `retired-N`。
3. 第 4 次及最后一次退出后额外静置至少 10 秒，采 `quiescent-after-4` 和 `quiescent`。运行中的 PID、进程启动 tick 或安装包摘要变化会拒绝当前检查点。

```sh
adb -s "$CANVEXA_ANDROID" install "$CANVEXA_ANDROID_APK"
python3 apps/benchmark/tools/record-android-native-heap.py \
  --device "$CANVEXA_ANDROID" --apk "$CANVEXA_ANDROID_APK" \
  --output "$CANVEXA_HEAP_RUN" --phase "$CANVEXA_HEAP_PHASE"
```

## B07 与混合长稳

单独的 B07 分段时间和窗口读回按 [B07 分段记录](h2-transfer-profile.md)。混合场景在同一进程中按以下顺序循环，计时至少 30 分钟。各 fixture 完成后用 Benchmark 的 Back 返回菜单，并采集同进程检查点。菜单冷态、首轮暖态、测试末尾和最终静置分别保留。

1. **B02 Standard** 执行固定 25 秒 pan/zoom 到结束。
2. **B03 Images** 等待 100 张图像就绪。执行 **Sample 8 s** 并在画布内部做约 0.76 秒来回平移，每次水平约为视口宽的 24%，同时少量垂直移动。记录实际 `camera-sample` 和图片质量、可见集、失败数。
3. **B06 High Refresh** 执行固定 25 秒 pan/zoom 到结束。
4. **B07 Raster pressure** 等待 100 张图像就绪。各轮交替普通增量、强制全量、丢 ACK 三种情形，观察目标完整版本提交和全部应消账回执归零。

```sh
adb -s "$CANVEXA_ANDROID" shell 'logcat -d --pid "$(pidof dev.canvexa.benchmark)" -v epoch -s ReactNativeJS:I' \
  | rg 'Canvexa (camera|B02|B03|B06|B07|scene)'
```

Native Heap Alloc/Size/Free 与 PSS、RSS、Graphics、SwapPss 分列。App 进入后台、设备失联、重启或负载未能完成时只报告实际覆盖。`camera-sample`、录制和提交统计描述负载执行，无法替代实际有效内容呈现。iOS 使用相同 fixtures 和 Release，并采用设备的物理内存及实际 drawable 证据。不同平台的进程内存口径分别判定。

轮次回读 `logcat` 时以设备日志的 epoch 时间为游标。日志环覆盖后，行数索引可以漏掉已经完成的负载。若发生采集间歇，单列暂停时长并按 `/proc` 起始 tick 确认仍是原进程。恢复后补齐负载时长，原来的内存起点继续保留。

## 取消与默认 CanvasView

E06 在 B07 等 100 张图像就绪后执行 **Test expired delta**。收到 `prepared` 和 `enqueued` 后于发布窗口内按 **Back**，打开 B02。等待至少 10.8 秒，核对同一进程的后续 `logcat`。新场景应报告 10,000 元素就绪，旧 `Canvexa B07 projection` 不应再输出压力结束和完整目标提交。

E08 的 Android 前后台恢复在同一 B07 增量入队后执行 `adb -s "$CANVEXA_ANDROID" shell input keyevent KEYCODE_HOME`，停留约 11 秒后返回原 Activity。核对 PID 与进程起始 tick 一致，观察目标 `submitted`、最终 `stillPending: 0`，再用 **Sample window scene** 核对目标 stamp。

E09 使用独立消费工程打包的三个 SDK。在 `GestureHandlerRootView` 下通过 `<CanvasView engine={engine} />` 挂载一个矩形文档。用 `onSelectionChange` 输出选择，用按钮对同一 engine 提交移动事务并显示 revision，再提供 canvas 挂载开关。运行 Release 后点选原位矩形，提交移位，分别点旧位置和新位置。验证四次卸载重挂中的新位置命中、revision 与 PID，并保留实际设备的进程采样。受控版本的保存重载另按 [独立消费](../../../profiles/release-consumer.md) 验证。

## 原生分配栈

候选 profileable Release APK SHA-256 `b61b4723cbfcf0f65e1c3a69099e934bfadacc467cc57c7296258b9a7cc2a163`。核对签名包中逐 ZIP 条目的内容摘要，和普通候选只有二进制 `AndroidManifest.xml` 不同。单独安装诊断包，在菜单启动 256 KiB 采样、64 MiB 共享缓冲的 trace。按同一 B02 步骤运行并保留时钟覆盖及 data loss 记录。普通候选性能和内存归档使用原普通 APK。[构建与解析命令](../../WP01/P0/production-hardening-diagnostics.md#复现命令) · [Perfetto 配置](../../../../apps/benchmark/tools/android-native-heap.pbtxt)

## 回归与数据图

```sh
pnpm test
pnpm typecheck
pnpm lint
python3 -B -m unittest discover -s apps/benchmark/tools -p test_hardening_capture.py
uv run --no-project --with matplotlib python apps/benchmark/tools/plot-android-scene-heap.py \
  docs/wp/WP01/P0/evidence/h1-android-native-heap-checkpoints.tar.gz \
  docs/wp/WP11/P0/evidence/h1-h2-android-checkpoints.tar.gz "$CANVEXA_HEAP_FIGURE" \
  --candidate-case decode-release-b02
```

物理设备测试和独立 SDK Release 模拟器检查分别登记。独立包用 `examples/react-native-consumer/materialize.sh` 打包后在外部目录安装和构建。[独立消费](../../../profiles/release-consumer.md)
