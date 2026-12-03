# P0 Composite JSX

外部包通过 `@canvexa/core` 注册 `CompositeElementDefinition`。 `geometry` 提供元素边界、端口、语义等描述，`compose` 在作者端返回 Canvas JSX。使用 TypeScript 时，将 `jsxImportSource` 设为 `@canvexa/core`，生产和开发模式分别使用 `react-jsx` 和 `react-jsxdev`。

Canvas JSX 支持 `rect`、`text`、`image`、`line`、`path`、`shape` 和有序 `group`。每个绘制节点和组提供稳定的 `key`。组键与子键组成视觉路径，兄弟键重复时拒绝候选。注册和属性更新在作者端完成展开和校验。Scene 保存经过验证的绘制指令、视觉键和命中区，同一 Document record 继续拥有作者属性、端口及编辑状态。预算为每棵树最多 512 次节点访问、24 层深度、128 条绘制指令和 64 个区域。

`hit` 声明局部矩形和 `select` 或 `edit` 动作。区域重叠时，后绘制的区域优先。手势记录开始时的视觉键、元素代际与场景版本。失效后取消动作。图元矩阵、祖先裁剪及实时变换参与命中。被选区域的行为通过画布现有选择和编辑入口执行。[外部卡片实现](../../packages/example-card/src/index.tsx)

## 双端 Release 与外部包验证

在 **M1 SDK** 中点击 Source card 外框，选中卡片。点击标题区进入文本编辑。验证时取消原位编辑，再从 **Canvas elements** 的 **Edit text** 使用独立系统编辑界面，把标签改为 `Source cardX`。提交产生一次事务。双端分别截取撤销、重做和 JSON 重载后的画布，像素均与对应参考状态一致。

初始三个卡片共有六个按键缓存的 Skia Picture。修改短标题后两端各重建一个，复用五个。随后阻塞 JS 8 秒并拖动卡片，两个平台均在阻塞窗口内更新卡片和连线。解除阻塞后各提交一次拖动，六个子图 Picture 均复用。

| Release 模拟器 | 改标题后变化像素 | JS 阻塞期间预览提交 | 拖动预览与提交后像素差 |
| --- | ---: | ---: | ---: |
| iOS 27.0 | 207 | 30 | 0 |
| Android API 36 | 137 | 33 | 0 |

用 `pnpm pack` 打包 Core 和示例卡片，在仓库外的目录仅从这两个归档加载公开入口。独立 TypeScript 6.0.3 程序用两种 JSX 模式编译运行，验证自定义元素与外部卡片的键、区域动作和 JSON 往返。 [构建摘要、缓存计数和像素差](../wp/WP05/P0/evidence/composite-jsx.json)

预编译定义的切换与拒绝见[定义热更新](definition-installation.md)。外部卡片也已通过[独立 React Native Release 应用](release-consumer.md)的双端模拟器检查，并验证可执行命中程序的安装和回退。其他可执行 ABI 与真机呈现仍待验收。[UI Worklet 命中程序](runtime-hit.md)
