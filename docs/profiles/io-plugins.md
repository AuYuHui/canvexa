# P1 导入与导出插件

宿主在同一个 `CanvasEngine` 注册打包时引入的编解码器。插件用命名空间键与版本标识，可以处理文本或 `Uint8Array`。每个引擎同时接受一个插件导入和一个插件导出。输入、输出各自受插件声明的上限约束。文本按 UTF-16 代码单元计数，二进制按字节计数，全局上限各为 16,777,216。

```ts
import { svgExporter, svgImporter } from '@canvexa/example-card/svg-codec';

engine.registerExporter(svgExporter);
engine.registerImporter(svgImporter);

const snapshot = engine.capturePluginExport(svgExporter.key, {
  target: { elementIds: ['artwork'] },
});
const { data } = await engine.startPluginExport(snapshot).result;

const imported = engine.startImport(svgImporter.key, data, [120, 80]);
const { roots } = await imported.result;
```

导入器返回序列化画布片段及根节点。引擎沿用片段校验、资源身份校验、ID 重映射和一次可撤销事务。解析期间若目标文档发生提交或重载，或原导入器已卸载，候选会退出。插件可以随片段提供 `discard` 以释放未提交的暂存资源。解析期间由插件负责尚未交回的资源，提交后由宿主管理已进入文档和历史的资源。

导出捕获与位图导出共用区域、选区、裁剪闭包、定义版本、字体、资源版本及像素上限校验。作业按捕获时的编码器和场景执行。调用方可以重复运行已捕获的快照，后续文档编辑和编码器卸载不会改变它。需要读取资源的编码器负责以快照中的版本获取并释放资源，按捕获时的策略报告实际占位资产。两个作业入口都提供取消和结果 Promise。

## 验证方法

在 Benchmark 进入 **SVG exchange**，选择 **Save SVG**、**Save via plugin** 和 **PNG region**。点击 **Clear** 后选择 **Import via plugin**，再导出 PNG。使用撤销和重做验证整组可编辑图元随一次导入事务切换。示例插件与原有 SVG 入口共用矢量解码和编码实现。[SVG 格式与支持范围](svg-webp.md)

## 双端 Release 模拟器结果

插件和内置入口在同一平台生成的 SVG 逐字节一致，iOS 为 2,683 字节，Android 为 2,686 字节。插件导入将文档从版本 2 推进至版本 3。撤销恢复空场景，重做恢复图形。内置导入也通过同一画布回归。

| 像素比较 | iOS 变化像素 | Android 变化像素 |
|---|---:|---:|
| 插件导入后的画布与初始画布 | 0 | 0 |
| 撤销导入后的画布与清空时的画布 | 0 | 0 |
| 重做导入后的画布与初始画布 | 0 | 0 |
| 插件导入前后的 568 × 440 PNG | 0 | 0 |
| 无损 WebP 与参考 PNG 的 RGBA | 0 | 0 |

两端均生成可解码的 230 × 152 元素 JPEG。独立消费应用从 SDK 归档安装插件，通过类型检查、可编辑导入、卸载编码器后运行冻结快照的验证。自动测试覆盖取消时的资源清理、文档版本变化、卸载重装、失败重试、大小上限和显式占位。真机和完整发布验收仍待完成。[iOS 证据](../wp/WP15/P1/evidence/ios-io-plugins.json) · [Android 证据](../wp/WP15/P1/evidence/android-io-plugins.json)
