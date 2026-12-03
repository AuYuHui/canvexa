# P1 音频波形与受控播放

`audio` 图元通过 `assetId` 引用文档中的音源。图元声明 `width`、`height`，并可设置 `label`、`waveformColor` 和 `placeholder`。可选的 `audioWaveform` 随资产记录保存，最多 128 个归一化的 `[minimum, maximum]` 峰值区间。SDK 提供 `prepareCanvasAudioWaveform`，可从解码的交错 PCM 取得每个时间区间中跨声道的峰值。未提供峰值时，图元使用相同边界的背景占位。

同一个音源版本的波形用于画布、静态导出、复制和离线资源包。替换音源后，投影随新资产的峰值或占位更新。PNG、JPEG 和 WebP 导出使用矢量波形。原音频数据由文档的资源账本持有。

宿主响应显式打开动作后调用 `getCanvasAudioTarget(engine, id)`，再把结果交给 `@canvexa/react-native/audio` 的 `CanvasAudioPlayer`。可选入口用 Expo Audio `58.0.12` 提供播放、暂停、跳转和原生状态。音频与视频适配器共用前后台和文档身份校验逻辑。离开前台会暂停，目标被删除、隐藏、替换或随文档重载后会关闭播放器。回到前台需要显式播放。Benchmark 的 Expo Audio 插件配置关闭录音权限和后台播放。 [Expo SDK 58 Audio](https://docs.expo.dev/versions/v58.0.0/sdk/audio/)

## 固定验收输入

在 Benchmark 选择 **Audio element**，点选波形并打开播放器。用 **Seek 2 s** 校验暂停跳转。**Replace source** 将单声道音源切换到波形不同的立体声音源。**Delete**、**Undo**、**Reload** 与 **Missing source** 验证关闭、恢复作者波形和缺失文件处理。

| 资源 | 固定值 | SHA-256 |
|---|---|---|
| `tone-1.wav` | PCM16，16 kHz，8 s，单声道 | `8d760ea9243bd37915c847ad624f461e4df43b53de710ea7d8322fa4de6bb2a5` |
| `tone-2.wav` | PCM16，16 kHz，8 s，双声道 | `6e6971e182503535b541f469cda4c0cafe5584b3babd329f099e664e9b50379d` |
| `audio-waveforms.json` | 每份音源 96 个峰值区间 | `b72fbbf3d34f800c4adc5fa39464cddafbbf1cc49c644ddf63ca9a900d0c1e9d` |

运行 `python3 apps/benchmark/tools/create-audio-fixtures.py` 可生成固定素材。自动测试会从两个 WAV 的实际样本重算波形，并验证序列化、离线复制、冲突处理、静态导出和目标撤销。真机输出、首次可闻延迟和长时资源门槛按发布验收另行测量。

### Release 模拟器验证

双端均验证了单声道和立体声 WAV 播放，Android 系统同时记录到活跃的 AudioTrack。Seek 前后的波形相差 0 像素。换源时旧播放器关闭且波形更新，撤销删除和重载后各自恢复与新音源波形逐像素一致的画面。两端都在音频播完后从开头重新播放。共用生命周期代码通过了视频的播放、暂停跳转、后台、换源、删除撤销、重载和失败回归。

| Release 模拟器 | 暂停 Seek | 返回前台后暂停位置 | 换源后波形变化像素 | 证据 |
|---|---:|---:|---:|---|
| iPhone 18 Pro Max · iOS 27.0 | 3.73 → 2.00 s | 3.65 s | 33,016 | [操作记录](../wp/WP13/P1/evidence/ios-audio-elements.json) · [单声道波形](../wp/WP13/P1/evidence/ios-audio-mono-waveform.png) |
| Android 16 · API 36 ARM64 | 1.16 → 2.00 s | 2.64 s | 22,829 | [操作记录](../wp/WP13/P1/evidence/android-audio-elements.json) · [立体声波形](../wp/WP13/P1/evidence/android-audio-stereo-waveform.png) |

缺失文件触发播放错误并显示原位占位。Expo Audio 的 Android 播放器可以在原生错误事件之后发出空错误的空闲快照。SDK 在加载前订阅状态并保留最近的错误，直到来源成功加载。双端 Release 均验证了错误能在后续状态更新中保持可见。
