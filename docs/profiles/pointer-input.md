# P1 鼠标与触控笔输入

鼠标主键沿用画布的点选、拖拽和提交路径。鼠标和触控笔悬停在选择工具下使用当前场景的命中、裁剪与分组范围，在命中元素上绘制临时轮廓。按下、离开或场景代际变化会撤除该轮廓。悬停只更新 Worklet 上的呈现状态。

## 压感笔迹

Pen 接收触控笔原生压力，把有效样本归一化到 `0–1`。压力与位置一起采样、压缩并保存。一条笔迹最多存 128 对样本，采样缺失时沿用该笔迹上一次有效压力。轮廓宽度从作者定义的 25% 增至 100%。普通触摸和早期无压力的笔迹使用原有定宽中心线。

`beginPenDraft` 和 `appendPenSample` 接受可选压力，`penPressureShape` 供 Worklet 预览和作者定义共用。Pen 的 `pressures` 与 `points` 一一对应。命中、边界与导出取自准备后的轮廓。松手后通过已有的 Pen 单次事务保存，系统取消回收草稿。撤销、重做和 JSON 重载按同一事务及文档契约处理。

## Release 验证

在 **Vector elements** 场景，Android 模拟器注入带原生鼠标／触控笔类型的悬停、主键拖拽、压力拖拽与取消。iOS 模拟器验证普通触摸的 Pen 路径。

| 验证项 | 观测结果 |
| --- | --- |
| Android 鼠标和触控笔悬停 | 各高亮 4,190 个画布像素，鼠标离开后与基线逐像素一致。文档保持 Revision 1 |
| Android 鼠标主键拖拽 | 一次提交到 Revision 2，撤销后 Source 回到 `(74,70)` |
| Android 压感笔迹 | 31 个样本，提交压力约 `0.109–0.950`。固定横截面的不透明笔迹宽度为 4 与 12 像素。取消保留 Revision 4，撤销、重做和重载通过 |
| Android JS 阻塞 8 秒 | 31 次压感预览录制提交，JS 恢复后一次作者提交。预览与提交画布逐像素一致 |
| iOS 普通触摸 | 一次定宽笔迹提交，撤销、重做与重载通过。重载后画布逐像素一致 |

独立消费应用从归档导入压力笔迹 API，通过类型检查并生成双端 Hermes bundle。实物鼠标和触控笔、iPad 指针仍待验收。[Android 指针证据](../wp/WP06/P1/evidence/android-pointer-input.json) · [iOS 触摸回归](../wp/WP06/P1/evidence/ios-pointer-input.json) · [键盘与关联元素](canvas-semantics.md#p1-键盘与关联元素)

## Android 模拟器复现

用 Release Benchmark 打开 **Vector elements**。用设备工具读取 `sdk-stage` 的屏幕区域，按 `640 × 560` 世界尺寸换算坐标。悬停使用 Source 中心附近 `(148,142)`，拖拽至 `(221,164)`。选择 **Draw pen** 后从 `(100,338)` 写到 `(540,338)`；第二条测试笔迹使用 `cancel` 动作。在启用 **Stall JS 8 s** 后，等阻塞开始再发送第一条压力轨迹。以下 Java 程序使用模拟器的测试 Shell 注入原始输入事件。[Release 构建步骤](../wp/WP01/P0/reproduction.md) · [指针探针源码](../../apps/benchmark/scripts/android/ProbeCanvasPointer.java)

```sh
CANVEXA_POINTER_TMP=$(mktemp -d)
javac -source 17 -target 17 -cp "$ANDROID_HOME/platforms/android-36/android.jar" \
  -d "$CANVEXA_POINTER_TMP" apps/benchmark/scripts/android/ProbeCanvasPointer.java
"$ANDROID_HOME/build-tools/36.0.0/d8" --lib "$ANDROID_HOME/platforms/android-36/android.jar" \
  --output "$CANVEXA_POINTER_TMP" "$CANVEXA_POINTER_TMP/ProbeCanvasPointer.class"
jar cf "$CANVEXA_POINTER_TMP/pointer.jar" -C "$CANVEXA_POINTER_TMP" classes.dex
adb -s "$CANVEXA_EMULATOR" push "$CANVEXA_POINTER_TMP/pointer.jar" /data/local/tmp/canvexa-pointer-probe.jar
adb -s "$CANVEXA_EMULATOR" shell CLASSPATH=/data/local/tmp/canvexa-pointer-probe.jar \
  app_process /system/bin ProbeCanvasPointer stylus drag "$X1" "$Y1" "$X2" "$Y2"
adb -s "$CANVEXA_EMULATOR" shell rm /data/local/tmp/canvexa-pointer-probe.jar
```
