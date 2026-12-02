# M0 资源与上游来源

## 可再分发的实验资源

字体原始文件来自 [Google Fonts 固定提交](https://github.com/google/fonts/tree/38f49ace70adb7c6cfa5953562eba3fd59a01cb7/ofl)。用 FontTools 4.61.1 将可变字体生成常规字重实例，随后按实验字集提取子集。两个 OFL 1.1 许可和版权声明随资源保存在 [assets/licenses](../apps/benchmark/assets/licenses/)。

| 资源 | 源文件与调整 | SHA-256 |
|---|---|---|
| noto-sans-latin.ttf | `ofl/notosans/NotoSans[wdth,wght].ttf`，wght=400、wdth=100，保留 ASCII | `cb253d738aaeb453483c4b464adad03ca2fea39690d871473970f724596c5217` |
| noto-sans-sc-fixture.ttf | `ofl/notosanssc/NotoSansSC[wght].ttf`，wght=400，固定实验汉字子集 | `cbba7700a7428787392416b0060d0223df4a031ef0c8e525abd0396122b5d38f` |
| fixture-tile.png | Canvexa 生成的 24×24 RGB 色块，无外部图像输入 | `de9bfb5c162a88a2c656d03fca85a98f4c904589c76a575f548d6989c06f76cc` |

## 参考实现

M0 没有引入 Leafer 或 xyflow 源文件。下面是后续算法审计的固定入口。复制源文件前逐项登记文件路径、提交哈希、许可、传递依赖、修改和验证用例。

| 参考 | 固定提交 | 审计范围 |
|---|---|---|
| [Leafer Core](https://github.com/leaferjs/leafer/tree/e416702d24d80ffb415db0b3dc44f001cedf998c) | `e416702d24d80ffb415db0b3dc44f001cedf998c` | 矩阵、路径、display、layout、watcher、selector、renderer、platform、canvas |
| [Leafer UI](https://github.com/leaferjs/leafer-ui/tree/32f360d150f478811f0f31b96eb34461dd82a05d) | `32f360d150f478811f0f31b96eb34461dd82a05d` | 图元、paint、文本、编辑和插件 |
| [xyflow](https://github.com/xyflow/xyflow/tree/9635a064f9d44cc10c460e3a0c9ca20ad0852450) | `9635a064f9d44cc10c460e3a0c9ca20ad0852450` | system/types、连线路由、连接索引、图关系、命中、缩放和 resize |
| [React Native Skia](https://github.com/wcandillon/react-native-skia/tree/v3.13.1) | `v3.13.1` | 当前依赖及 API 来源。M0 使用公开 Canvas、Picture、Graphite context。 |

### 首轮源码核对

- Leafer Core 的 `packages/math/src/index.ts` 导出矩阵、边界和点计算，适合优先隔离纯算法。路径从 `packages/path/src/index.ts` 开始核对。 `packages/partner/renderer/src/Renderer.ts` 依赖 `ILeaferCanvas` 和 `Platform`，只参考其调度职责。
- Leafer UI 的 `packages/display/src/Text.ts` 依赖 `ILeaferCanvas`、UI 注册和自身文本转换。Canvexa 的 M0 使用本地字体和 Skia，文字宿主及布局协议由 Canvexa 定义。
- xyflow 的 `packages/system/src/utils/edges/bezier-edge.ts` 与 `packages/system/src/utils/connections.ts` 是路由与连接索引的候选。前者引用 `Position`，后者依赖类型与节点/端口键约定。键格式、端点顺序和边界测试在引入前逐项验证。 `xyhandle`、`xypanzoom`、`xyresizer` 留作交互行为参考。
