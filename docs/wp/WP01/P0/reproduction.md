# M0 复现步骤

从仓库根目录安装并检查。

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm benchmark:bundle
```

iOS Release 模拟器构建可从 `apps/benchmark` 执行以下命令。真机需要可用的本地签名配置。

```sh
pnpm run build-sdk
pnpm exec expo run:ios --configuration Release --device --no-bundler
```

Android Release APK 可在生成原生工程后构建。下面以 ARM64 为运行目标。

```sh
# 从 apps/benchmark 执行
pnpm run build-sdk
pnpm exec expo prebuild --platform android --no-install
cd android
./gradlew app:assembleRelease -PreactNativeArchitectures=arm64-v8a
```

Gradle 下载遇到网络问题时，可只对这次命令传入本机 HTTP 代理。

```sh
CANVEXA_PROXY_HOST=127.0.0.1
CANVEXA_PROXY_PORT=7897
JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:+${JAVA_TOOL_OPTIONS} }-Dhttps.proxyHost=${CANVEXA_PROXY_HOST} -Dhttps.proxyPort=${CANVEXA_PROXY_PORT} -Dhttp.proxyHost=${CANVEXA_PROXY_HOST} -Dhttp.proxyPort=${CANVEXA_PROXY_PORT} -Dhttp.nonProxyHosts=localhost|127.*" \
  ./gradlew app:assembleRelease -PreactNativeArchitectures=arm64-v8a
```

APK 位于 `apps/benchmark/android/app/build/outputs/apk/release/app-release.apk`。

## 操作

1. 冷启动应默认打开 Mixed scene 和 GraphiteView。切换到 Canvas，确认相同初始姿态显示相同布局。两个宿主都应支持拖拽平移和双指缩放。
2. 切换 Dense text，确认中英文标签和连接线。分别点 Run 25 s，等状态显示 Replay complete。5 s 后开始采样，Graphite 统计随 `[Canvexa M0]` 日志输出。在回放中点 Stall JS 500 ms 可触发一次有界阻塞。
3. 点 Edit in place，然后点场景内的 TextInput。输入测试文本后关闭并再次打开，确认草稿和焦点路径。切换宿主重新做一遍。
4. 在 GraphiteView 点 Fail next draw，等待面板报告录制停止。点 Remount，确认新视图恢复显示。分别让应用进入后台并恢复，记录是否重建、异常或掉草稿。
5. 真机回放按 [M0 配置](../../../profiles/m0.md) 归档设备、trace、可见响应和原生观察结果。
