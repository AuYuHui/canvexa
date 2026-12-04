<div align="center">

# Canvexa · 拓画

**一个引擎，无限可能。**

基于 Skia V3 Graphite（`SkiaGraphiteView` — iOS Metal / Android Vulkan 1.1+）与 UI 线程 Worklets 构建的高性能、可扩展 React Native 2D 图形与无限画布 SDK。

[English](README.md) | 简体中文

[![npm @canvexa/core](https://img.shields.io/npm/v/@canvexa/core?label=%40canvexa%2Fcore)](https://www.npmjs.com/package/@canvexa/core)
[![npm @canvexa/react-native](https://img.shields.io/npm/v/@canvexa/react-native?label=%40canvexa%2Freact-native)](https://www.npmjs.com/package/@canvexa/react-native)
[![CI](https://github.com/AuYuHui/canvexa/actions/workflows/ci.yml/badge.svg)](https://github.com/AuYuHui/canvexa/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)

</div>

---

## 引擎渲染与能力实拍

以下画面均由 `@canvexa/core` + `@canvexa/react-native` 直接在 Skia V3 Graphite 引擎上实时渲染：

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/assets/sdk-paint-effects.png" alt="线性/径向渐变、对齐描边、阴影、高斯模糊、遮罩与混合模式" width="280" />
      <br />
      <sub><b>矢量绘制与高级合成</b><br />渐变、阴影、模糊、遮罩与 12 种混合模式</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/sdk-selection-transform.png" alt="多选仿射变换框、旋转句柄、端口、带标签连线与图片填充" width="280" />
      <br />
      <sub><b>多选仿射变换与图连线</b><br />变换句柄、端口连接与带标签连线</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/sdk-batch-marquee.png" alt="高密度节点图与端口批量框选" width="280" />
      <br />
      <sub><b>高密度框选与拓扑交互</b><br />1,000+ 可交互节点、动态端口与连线</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <img src="docs/assets/sdk-rich-text.png" alt="复杂脚本富文本：中英混排、阿拉伯语 RTL、天城文连字与彩色 Emoji" width="280" />
      <br />
      <sub><b>复杂文字与富文本排版</b><br />中英、阿拉伯语 RTL、天城文与彩色 Emoji</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/sdk-large-scene-lod.png" alt="10,000 元素与 100 张图片并发 LOD 渲染" width="280" />
      <br />
      <sub><b>万级元素与百图 LOD</b><br />空间裁剪、异步解码与有界内存治理</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/sdk-sksl-shader.png" alt="自定义 SkSL 着色器与偶奇镂空路径虚线描边" width="280" />
      <br />
      <sub><b>自定义 SkSL 着色器与路径</b><br />运行时 Shader、镂空路径与虚线描边</sub>
    </td>
  </tr>
</table>

---

## SDK 能做什么、能处理什么

| 能力域 | 具体能力与可承接的业务场景 |
|---|---|
| **2D 图元与高级绘制** | 内置 `rect`、`ellipse`、`arc`、`line`、`path`、`polygon`、`star`、`pen`（压感笔迹）、`arrow`、`text`、`image` 与 `group`/`frame`/`box` 容器；支持线性/径向渐变、内外居中对齐描边、虚线、投影、高斯模糊、矢量与 Alpha/Luminance 位图遮罩、12 种 Skia 混合模式、`saveLayer` 组隔离与自定义 **SkSL 运行时着色器**。 |
| **大场景与 60/120 fps 性能** | 可承接 **10,000+ 元素与 100+ 并发图片**；内置视口空间裁剪、静态 `SkPicture` 合批、相机相对 **Floating Origin**（`±1,000,000` 超大坐标下无浮点抖动）、缩略图 ↔ 原图 LOD 滞回切换、4 态自适应画质（`NORMAL` / `PRESSURE` / `SATURATED` / `RECOVERING`）与 10 桶 `CanvasResourceLedger` 跨 Runtime 内存总账。 |
| **UI 线程交互与图形编辑** | 平移、焦点缩放、惯性、框选 / 套索、多元素仿射变换（移动 / 缩放 / 旋转 / 倾斜 / 翻转）、网格与智能对齐参考线、嵌套组内编辑、路径与连线控制点编辑、图片裁剪、悬停与触控笔输入全部运行在 **UI Worklet 线程**，交互期间零逐帧 React 重渲染。 |
| **节点图、端口与连线路由** | 多端口 / 动态端口节点、连接校验与连接索引（`getConnections`）、内置直线 / 贝塞尔曲线 / 折线 / 圆角折线与自定义路由插件、7 种端点箭头标记、连线标签、拖端口新建与重连、跨组边界路由。 |
| **布局与容器体系** | 自由布局、绝对锚点约束、容器轮廓裁剪与折叠、内置 **Flex / Wrap / Grid** 流式布局（支持 padding / gap / 自动度量），并支持外部注册自定义布局插件。 |
| **富文本、原生输入与无障碍** | 基于 Skia Paragraph 与 `CanvasFontRegistry` 支持中英混排、RTL 阿拉伯语、天城文连字、彩色 Emoji 与区间富文本格式化；提供受限原位原生 `TextInput`（含 IME 组合态保护、草稿恢复与显式 `screen` 降级）及 `CanvasSemantics`（VoiceOver / TalkBack / 外接键盘导航）。 |
| **不可变文档、动画、媒体与 I/O** | 版本化不可变文档、原子事务、撤销 / 重做历史、Schema 迁移、未知图元类型无损保留、防截断自动保存日志、变换 / 相机 / 外观时间线动画、GIF / 动态 WebP、可选 `@canvexa/react-native/video` 与 `/audio` 子路径、冻结离屏 PNG / JPEG / WebP 导出，以及可编辑 SVG 往返导入导出。 |
| **插件扩展与内置控件** | 通过 `defineElement`（支持 Skia / Composite JSX / Native / Hybrid 模式）与 `engine.use(plugin)` 扩展自定义图元、UI Worklet 命中程序、工具、命令、输入路由、布局 / 效果 / I/O 插件；内置 Context 联动的 `Controls`、`CanvasToolbar`、`SelectionToolbar`、`CanvasAnchoredOverlay`、`CanvasPortal`、`CanvasMiniMap`、`CanvasScrollbars`、`CanvasInspector` 与同帧标尺。 |

---

## 安装

```sh
pnpm add @canvexa/core @canvexa/react-native \
  react-native-skia react-native-reanimated react-native-worklets react-native-gesture-handler
```

- **下游零补丁**：直接从 npm 安装即可运行，无需对 `react-native-skia` 或 `react-native-worklets` 打任何本地补丁。
- **环境要求**：React `>=19.0.0`、React Native `>=0.82.0`（已在 RN `0.88.1` / Expo `58.1.0` 验证）、`react-native-skia >=3.13.0`（Graphite）、`react-native-reanimated >=4.0.0`、`react-native-worklets >=0.14.0`、`react-native-gesture-handler >=3.0.0`；平台要求 iOS `16.4+`（Metal）与 Android API `26+`（Vulkan 1.1+）。
- 可选媒体子路径（`@canvexa/react-native/video`、`/audio`）按需安装 `expo-video` / `expo-audio`。

完整配置说明见 [快速上手](docs/getting-started.md) 与 [兼容矩阵](docs/compatibility.md)。

---

## SDK 代码示例

### 1. 无限画布、图连线与内置控件

```tsx
import { useMemo } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { CanvasEngine } from '@canvexa/core';
import {
  Background,
  CanvasMiniMap,
  CanvasProvider,
  CanvasView,
  Controls,
  SelectionToolbar,
} from '@canvexa/react-native';

export function App() {
  const engine = useMemo(() => {
    const instance = new CanvasEngine('diagram');
    instance.transaction('创建节点与连线', (tx) => {
      tx.create({
        id: 'source',
        type: 'rect',
        props: { x: 80, y: 120, width: 200, height: 100, fill: '#1E293B', stroke: '#60A5FA', strokeWidth: 2, cornerRadius: 12 },
      });
      tx.create({
        id: 'target',
        type: 'rect',
        props: { x: 400, y: 200, width: 200, height: 100, fill: '#1E293B', stroke: '#34D399', strokeWidth: 2, cornerRadius: 12 },
      });
      tx.create({
        id: 'edge-1',
        type: 'connector',
        props: {
          source: { kind: 'element', elementId: 'source' },
          target: { kind: 'element', elementId: 'target' },
          route: 'bezier',
          label: 'Depends on',
        },
      });
    });
    return instance;
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <CanvasProvider engine={engine}>
        <CanvasView engine={engine} style={{ flex: 1 }} enableInPlaceEditing showSemantics>
          <Background variant="dots" gap={24} majorGap={4} />
          <SelectionToolbar />
        </CanvasView>
        <CanvasMiniMap />
        <Controls />
      </CanvasProvider>
    </GestureHandlerRootView>
  );
}
```

### 2. 细粒度响应式 Hooks（不触发逐帧重渲染）

```tsx
import { Pressable, Text, View } from 'react-native';
import { useCommand, useHistory, useSelection, useViewport } from '@canvexa/react-native';

export function CanvasHud() {
  const { camera, fitAll } = useViewport();
  const { count } = useSelection();
  const { canUndo, canRedo, undo, redo } = useHistory();
  const { transaction } = useCommand();

  const addShape = () => {
    transaction('新增图形', (tx) => {
      tx.create({
        id: `rect-${Date.now()}`,
        type: 'rect',
        props: { x: 160, y: 160, width: 160, height: 100, fill: '#3B82F6', cornerRadius: 10 },
      });
    });
  };

  return (
    <View style={{ flexDirection: 'row', gap: 12, padding: 12 }}>
      <Text>{Math.round(camera.zoom * 100)}% · 已选 {count} 项</Text>
      <Pressable onPress={addShape}><Text>+ 新增</Text></Pressable>
      <Pressable disabled={!canUndo} onPress={undo}><Text>撤销</Text></Pressable>
      <Pressable disabled={!canRedo} onPress={redo}><Text>重做</Text></Pressable>
      <Pressable onPress={() => fitAll(48)}><Text>适应画布</Text></Pressable>
    </View>
  );
}
```

### 3. 自定义图元与插件扩展（`defineElement` + `engine.use`）

```ts
import { CanvasEngine, defineElement, isJsonObject, type CanvasPlugin } from '@canvexa/core';

interface BadgeProps {
  readonly width: number;
  readonly height: number;
  readonly label: string;
}

const badgeDefinition = defineElement<BadgeProps>({
  type: 'custom.badge',
  version: 1,
  defaults: { width: 180, height: 64, label: 'Ready' },
  schema: (v): v is BadgeProps =>
    isJsonObject(v) && typeof v.width === 'number' && typeof v.height === 'number' && typeof v.label === 'string',
  prepare: (props) => ({
    bounds: [0, 0, props.width, props.height],
    ports: [
      { id: 'in', position: [0, props.height / 2], direction: 'in' },
      { id: 'out', position: [props.width, props.height / 2], direction: 'out' },
    ],
    draw: [
      { kind: 'rect', rect: [0, 0, props.width, props.height], radius: 10, fill: '#1E293B', stroke: { color: '#38BDF8', width: 2 } },
      { kind: 'text', rect: [12, 18, props.width - 24, props.height - 36], text: props.label, color: '#F8FAFC', fontSize: 16 },
    ],
  }),
});

const badgePlugin: CanvasPlugin = {
  id: 'custom.badge-plugin',
  elements: [badgeDefinition],
};

const engine = new CanvasEngine('extensible-canvas');
engine.use(badgePlugin);
```

更多高级扩展（Composite JSX、UI Worklet 自定义命中、自定义工具、连线路由、布局 / 效果 / I/O 插件、SkSL 着色器与原生编辑面板）可参考 [packages/example-card](packages/example-card/src/index.tsx)。

---

## 仓库结构

| 路径 | 包名 / 职责 |
|---|---|
| `packages/core` | `@canvexa/core` — 不可变文档、图元注册表、事务、历史、`ElementHandle`、布局、图连线、动画、SVG / 导出 / 离线包、`defineElement` 与 `CanvasPlugin`。子路径：`.`、`./jsx-runtime`、`./svg`。 |
| `packages/react-native` | `@canvexa/react-native` — `CanvasProvider`、`<CanvasView>`、`<Background>`、9 个 Hooks、UI Worklet 渲染与手势、`NativeInPlaceTextEditor`、`CanvasSemantics`、`CanvasFontRegistry`、`CanvasResourceLedger`、内置控件与 `DefaultGpuUnavailableView`。子路径：`.`、`./interaction`、`./video`、`./audio`。 |
| `packages/example-card` | `@canvexa/example-card` — 外部扩展参考包，覆盖 Composite JSX、UI 命中 Worklet、插件、SkSL Shader、LOD、栅格缓存与检查器。 |
| `examples/react-native-consumer` | 独立外部 Expo 消费工程，从打包后的 `.tgz` 安装 SDK 进行零工作区依赖验证。 |
| `apps/benchmark` | `@canvexa/benchmark` — 原生 Expo 性能基准应用，用于验证 Skia Graphite 负载、资源总账与故障恢复。 |
| `apps/boards` | `@canvexa/boards` — 基于公开 SDK 构建的白板参考应用。 |

---

## 文档导航

完整文档索引见 [docs/README.md](docs/README.md)：

- [快速上手（Getting Started）](docs/getting-started.md) — 安装、Peer 依赖、Expo / RN 集成与本地独立消费端验证
- [兼容矩阵（Compatibility Matrix）](docs/compatibility.md) — 已验证的 React Native、Expo、Skia V3、iOS 与 Android 基线
- [架构设计](docs/architecture/canvas-runtime.md) — [Canvas Runtime](docs/architecture/canvas-runtime.md) · [跨 Runtime 场景交接](docs/architecture/scene-handoff.md) · [资源生命周期治理](docs/architecture/resource-lifecycle.md)
- [上游 Skia 补丁说明](docs/upstream-patches.md) — 为何外部应用零补丁即可运行，以及上游 Skia 内存优化 PR 追踪
- [演进路线图（Roadmap）](docs/roadmap.md) — 多视口、实时协同、超大文档流式加载等后续方向
- [变更日志（CHANGELOG）](CHANGELOG.md) · [第三方许可声明（THIRD_PARTY_NOTICES）](THIRD_PARTY_NOTICES.md)

---

## 本地开发与验证

仓库根目录使用 Node.js `22.22.1` 与 pnpm `12.21.0`：

```sh
pnpm install --frozen-lockfile
pnpm build         # 构建全部工作区包
pnpm lint          # 1,000 行单文件门禁 + oxlint --deny-warnings
pnpm typecheck     # 构建 + 全工作区 TypeScript 类型检查
pnpm test          # 构建 + Vitest 单元测试（106 文件 / 538 用例）
python3 -B -m unittest discover -s apps/benchmark/tools -p test_hardening_capture.py
pnpm benchmark:bundle
```

## 自动发版流程

`@canvexa/core` 与 `@canvexa/react-native` 的 npm 发版已通过 [.github/workflows/release.yml](.github/workflows/release.yml) 自动化：

1. 同步更新 `packages/core/package.json`、`packages/react-native/package.json` 版本号与 [CHANGELOG.md](CHANGELOG.md)。
2. 确认仓库已配置 `@canvexa` 的 npm 发布凭据（`NPM_TOKEN` 或 npm Trusted Publishing OIDC）。
3. 推送对应版本标签（如 `git tag v0.1.0 && git push origin v0.1.0`），或在 GitHub Actions 手动执行 **Release SDK**（可先开启 `dry_run: true` 演练）。

## 开源协议

本项目基于 [Apache License, Version 2.0](LICENSE) 开源。第三方字体与运行时依赖归属见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
