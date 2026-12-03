# M0 资源与上游来源

## 可再分发的实验资源

字体原始文件来自 [Google Fonts 固定提交](https://github.com/google/fonts/tree/38f49ace70adb7c6cfa5953562eba3fd59a01cb7/ofl)。用 FontTools 4.61.1 将可变字体生成常规字重实例，随后按实验字集提取子集。两个 OFL 1.1 许可和版权声明随资源保存在 [assets/licenses](../apps/benchmark/assets/licenses/)。

| 资源 | 源文件与调整 | SHA-256 |
|---|---|---|
| noto-sans-latin.ttf | `ofl/notosans/NotoSans[wdth,wght].ttf`，wght=400、wdth=100，保留 ASCII | `cb253d738aaeb453483c4b464adad03ca2fea39690d871473970f724596c5217` |
| noto-sans-sc-fixture.ttf | `ofl/notosanssc/NotoSansSC[wght].ttf`，wght=400，固定实验汉字子集 | `cbba7700a7428787392416b0060d0223df4a031ef0c8e525abd0396122b5d38f` |
| fixture-tile.png | Canvexa 生成的 24×24 RGB 色块，无外部图像输入 | `de9bfb5c162a88a2c656d03fca85a98f4c904589c76a575f548d6989c06f76cc` |

## B11 P1 复杂脚本文字资源

三个子集随 Benchmark 分发。它们使用 Canvexa B11 字体名称并附带各自的 OFL 1.1 许可与版权声明。阿拉伯文和天城文字体保留 GSUB 与 GPOS 布局特性，Emoji 字体保留 GSUB、COLRv1 与 CPAL 色板。

| 资源与许可 | 上游源文件 | 子集 SHA-256 |
|---|---|---|
| `b11-arabic.ttf` · [OFL](../apps/benchmark/assets/licenses/b11-arabic-OFL.txt) | Google Fonts 固定提交的 `ofl/notosansarabic/NotoSansArabic[wdth,wght].ttf` | `248232f746bdf937bfec6036c7704c5644aa7058d08b25bf3ad076a14b5f12c3` |
| `b11-devanagari.ttf` · [OFL](../apps/benchmark/assets/licenses/b11-devanagari-OFL.txt) | Google Fonts 固定提交的 `ofl/notosansdevanagari/NotoSansDevanagari[wdth,wght].ttf` | `37f86ff5f91454e61ca0eec863cad15791f258f36735c9ca25dd7b451c10d445` |
| `b11-emoji.ttf` · [OFL](../apps/benchmark/assets/licenses/b11-emoji-OFL.txt) | `fonts/Noto-COLRv1.ttf`，提交 `8998f5dd683424a73e2314a8c1f1e359c19e8742` [Noto Emoji v2.051](https://github.com/googlefonts/noto-emoji/releases/tag/v2.051) | `398103ad6fd2fe568c636a2023b00ce891a8410daf531d7a3d1c2a4a70b264ce` |

将上游文件保存为 `arabic.ttf`、`devanagari.ttf`、`emoji.ttf` 后，用 FontTools 4.61.1 运行 `python apps/benchmark/tools/build-b11-fonts.py <输入目录> <输出目录>`。脚本核验上游 SHA-256，并按固定 [文本样本](../apps/benchmark/src/fixtures/b11-rich-text.json) 生成子集。重新执行后已比对三个输出的字节。

## 参考实现

WP0 的分功能审计已登记 Leafer Core、Leafer UI、Leafer-in、xyflow 和 Skia 的固定源码文件、许可及项目落点，包含 Skia patch 的安装字节比对。 [WP00.P0 源码审计](wp/WP00/P0/acceptance.md)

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
