# 自定义元素 Inspector

外部 Draw、Composite 和带 Native 输入描述的元素可以通过 `ElementDefinition.inspector` 声明属性项。React Native 的 `CanvasInspector` 使用屏幕尺寸显示属性表单。表单数据来自 Registry 和当前 Scene，输入草稿留在表单内，一次 **Apply** 通过同一作者引擎执行一笔可撤销命令。

```tsx
import { canvasInspectorCommand, canvasInspectorRequest, getCanvasInspector } from '@canvexa/core';
import { inspectorCard } from '@canvexa/example-card/inspector';
import { CanvasInspector } from '@canvexa/react-native';

engine.register(inspectorCard);
engine.registerCommand(canvasInspectorCommand);

// 在画布协调器确认选择及交互状态后打开。
const model = getCanvasInspector(engine, selectedId);
const panel = model && <CanvasInspector model={model} onCancel={close} onApply={(changes) => {
  const receipt = engine.dispatchCommand(canvasInspectorRequest(model, changes, originId, nextSequence()));
  if (receipt.status === 'rejected') {
    engine.acknowledgeExtensionCommand(receipt);
    return receipt.reason;
  }
  // 宿主在应用对应的 Scene 后确认有变更的回执。
  if (receipt.commit) publishScene(engine.scene, receipt);
  else engine.acknowledgeExtensionCommand(receipt);
  close();
}} />;
```

每个定义可声明 1–16 个顶层属性，支持文本、布尔、数值区间与步长、十六进制颜色和字符串选项。字段需要与同名默认值兼容。版本较早的已保存元素只显示当前值符合字段约束的属性。定义、字段和草稿以 Registry、Scene 和短期 UI 状态为准，文档只保存作者属性。

命令核对文档代、场景版本、Registry 版本及元素代，并用字段规则和元素 Schema 校验整笔修改。锁定的元素以只读形式展示。取消、返回和应用转到后台时放弃表单草稿。第三方宿主在开启 Inspector 时须仲裁画布手势，并用选中元素打开表单。已打开的 Inspector 绑定捕获时的场景，场景变更后须重新打开。

在 Benchmark 进入 **Inspector**，点击卡片后选择 **Inspect selection**。属性会参与正式的绘制、几何和端口投影，**Undo**、**Redo** 和 **Save & reload** 从同一份文档读取结果。

## Release 模拟器验证

iOS 和 Android 的 Release 构建均验证了无效数值提示及修正、锁定只读、取消草稿和应用退到后台后的草稿销毁。一次 Apply 写入五个属性，文档版本从 1 到 2，卡片可见宽度从 168 到 200。Undo 恢复原值，Redo 与重载恢复整笔修改。

将画布从 `1.00×` 放大至约 `3×` 后，表单输入框宽高保持相同。独立消费项目从公开 SDK 归档通过类型检查，并生成双端生产 Hermes bundle。真机输入和无障碍能力仍待验收。[iOS 记录](../wp/WP10/P1/evidence/ios-custom-inspector.json) · [Android 记录](../wp/WP10/P1/evidence/android-custom-inspector.json)
