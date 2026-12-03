# P0 多行文本

标准 `text` 元素通过 `props.paragraph` 启用固定框排版。 `width` 和 `height` 定义同一个本地区域，用于换行、裁剪、边界和命中。显式换行保留，超过框高的部分裁剪，达到 `maxLines` 时使用省略号。历史记录和自定义 Draw 可继续使用原有基线坐标和单行格式。

```ts
tx.create({
  id: 'title',
  type: 'text',
  props: {
    label: 'Canvexa 中文\nSecond line',
    width: 176,
    height: 110,
    size: 18,
    color: '#eef5ff',
    paragraph: {
      fontFamilies: ['Helvetica', 'sans-serif'],
      fontWeight: 700,
      lineHeight: 32,
      align: 'center',
      maxLines: 3,
    },
  },
});
```

字号和行高以画布单位表示。段落支持左、中、右对齐，字号 1–1024，行高 1–4096，字重 100–900，行数上限 128。指定字体按名称交给 Skia 的平台字体管理器，缺失字形使用平台 fallback。宽高由作者给定，本文的样本采用平台原生字体。自定义 Draw 若声明段落，则 `at` 表示左上角，`paragraph.width` 和 `paragraph.height` 必须落在元素声明的边界内。

## 双端 Release 模拟器

在 Benchmark 选择 **Text paragraphs**，九个固定框覆盖中英混排、三种对齐、正常和加粗字重、等宽字体、两种行高、自动换行及两行省略。截图都显示了示例中的汉字。像素测量确认三种对齐的位置、字重及等宽字形的差异，48 单位行高的两行墨迹间隔大于 24 单位的对应样本。

点 **Edit source text** 打开独立的多行系统编辑界面。输入第三行并按 **Done**，两端均只提交一次，文档从 Revision 1 到 2。撤销恢复原先两行，重做与 JSON 保存重载均恢复第三行。取消另一份草稿后，文档保持 Revision 4。多行编辑完成后由 Skia 重新排版。

| 平台 | 提交后变化像素 | 撤销与初始像素差 | 重做、重载、取消与提交后像素差 |
| --- | ---: | ---: | ---: |
| iOS 27.0 | 1,382 | 0 | 0 |
| Android API 36 | 936 | 0 | 0 |

[iOS 画布](../wp/WP13/P0/evidence/ios-paragraphs.png) · [Android 画布](../wp/WP13/P0/evidence/android-paragraphs.png) · [构建及测量数据](../wp/WP13/P0/evidence/text-paragraphs.json)

真机输入法组合与焦点、原位交接、字体来源和回退的完整支持矩阵、冷态字体性能仍待验收。

## P1 富文本与双向段落

标准 `text` 元素使用 `props.spans` 为字符串区间声明样式。区间为有序、互不重叠的半开 UTF-16 范围，一段文字最多 128 个样式区间，区间边界须落在完整码点之间。区间外沿用元素和段落的基础样式。每段可指定颜色、字号、字体、字重、正体或斜体、下划线或删除线。段落可显式指定 `direction: 'ltr' | 'rtl'`，`start` 和 `end` 按该方向解释。

```ts
tx.create({
  id: 'caption',
  type: 'text',
  props: {
    label: 'Canvexa 中文',
    width: 210,
    height: 72,
    size: 18,
    color: '#eef5ff',
    paragraph: { direction: 'ltr', align: 'start', lineHeight: 30 },
    spans: [{ start: 0, end: 7, style: { size: 26, color: '#80dfff', fontWeight: 700 } }],
  },
});
```

Skia 用一个 Paragraph 对整段文字换行、处理双向顺序并绘制。第三方元素可在 Draw 指令中声明段落和样式区间，并用 `textSpansProperty` 指定与 `textProperty` 配对的作者属性，使 EditSession 同时维护草稿和格式。原生系统负责编辑和选区。每次输入事件按一个连续替换处理，保留变化区间两侧的样式。替换内容继承起点处的样式，纯插入优先继承左侧字符的样式。最终提交以一次事务写入正文和区间，期间外部格式变更会让旧会话进入冲突状态。

在独立消费应用中点 **Add rich text**，可查看带样式的中英混排、阿拉伯文和 emoji。选中样本后点 **Edit text**，通过原生多行输入修改正文，组合输入结束后按 **Done** 提交。

双端独立 Release 模拟器都显示了混排、右到左的阿拉伯文和带肤色的 emoji。通过原生输入在斜体末尾添加 ` proof`，两端均先收到原生结束事件，再写入一次事务。新增文字继承颜色、斜体和下划线，前两行画面逐像素保持。取消和撤销与初始画面一致，重做及 JSON 重载与提交画面一致。自动测试另覆盖组合输入保护、并发格式冲突和 UTF-16 边界。字体及字形支持矩阵、B11 压力和真机输入法待验收。

- [独立构建、编辑事件与像素统计](../wp/WP13/P1/evidence/rich-text.json)
- iOS [初始画面](../wp/WP13/P1/evidence/ios-rich-text-created.png) · [提交画面](../wp/WP13/P1/evidence/ios-rich-text-committed.png)
- Android [初始画面](../wp/WP13/P1/evidence/android-rich-text-created.png) · [提交画面](../wp/WP13/P1/evidence/android-rich-text-committed.png)

## 画布文本选区

选中一个固定框段落后，`prepareCanvasTextSelection` 会以绘制时相同的 Skia Paragraph 参数准备当前可见行的几何。选择模式只保留当前段落的普通几何数据，UI Worklet 用段落和场景矩阵直接计算命中、光标、选区和端点手柄。朝任一方向拖动都会返回有序的 UTF-16 范围，来自 RTL 字形的视觉坐标按其逻辑偏移解释。字素的范围边界遵循 Skia 的段落查询约定。[Skia Paragraph 实现](https://skia.googlesource.com/skia.git/%2B/refs/heads/chrome/m158_8127_36/modules/skparagraph/src/ParagraphImpl.cpp)

在独立消费应用添加富文本样本后，点 **Select text** 可在段落内点选光标、拖动文字或调整选区两端。取消手势会恢复上次选区。画布选区在发布场景变化时撤销，不进入文档、历史或导出。点 **Edit text** 可把选中的范围交给原生编辑器。

双端独立 Release 模拟器都在作者 JS 阻塞 7 秒时画出中英混排选区，阻塞期间与恢复后的画面逐像素一致。两端均选择了完整的 `👋🏽` 范围 `[25, 29)`，并用手柄将另一端延伸到 `[12, 29)`。首次选中的 emoji 交给原生编辑器后，两端都仅替换这组字符并写入一次事务。撤销恢复初始画面，JSON 重载撤销瞬态选区且保留文档版本。Android 系统取消另验证了恢复之前的选区，恢复前后零像素差。类型检查、lint 和 256 项自动测试均通过。

- [独立构建、字符偏移、原生事件和画面比较](../wp/WP13/P1/evidence/canvas-text-selection.json)
- iOS [JS 阻塞选区](../wp/WP13/P1/evidence/ios-text-selection-blocked-range.png) · [emoji 选区](../wp/WP13/P1/evidence/ios-text-selection-emoji-range.png)
- Android [JS 阻塞选区](../wp/WP13/P1/evidence/android-text-selection-blocked-range.png) · [手柄扩展](../wp/WP13/P1/evidence/android-text-selection-handle-adjusted.png) · [取消后恢复](../wp/WP13/P1/evidence/android-text-selection-cancel-restored.png)
