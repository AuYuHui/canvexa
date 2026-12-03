# 画布资源持有与退休

Resource Ledger 为应用层引用分配可追踪的 ID，记录类型、Owner Runtime、创建时间、已知代际、大小依据和持有者。应用仍沿原有缓存与任务保有真正的资源。Ledger 用对象弱索引辨识本地等同句柄，记录只保留元数据；释放 lease 更新引用计数，最后一个引用离开会记释放原因。单一对象跨多个持有者只计一次字节。不同 Runtime 的不透明 wrapper 或原生底层标识尚无法全局对齐时，只能报告各自覆盖域。[Ledger 实现](../../packages/react-native/src/resource-ledger.ts)

活动投影账户是 RN 根据 UI 安装回执维护的逻辑镜像。RN 差分基线、UI 物化 wrapper 和各自的原生引用仍需拆开登记。最后一个应用 lease 释放后会删除该资源的活动记录，保留释放总计及最新终结记录，逐对象的历史释放轨迹尚未覆盖。

| 资源 | 当前可执行的持有关系 | 仍需观测 |
|---|---|---|
| Prepared Scene、Serialized Payload | 发送时登记 pending scene 和传输 wrapper。版本匹配的逻辑 ACK 激活镜像并释放旧 transport holder；取消、失败、替换和退出释放各自持有者 | 已进入 Worklets／Hermes 缓存的底层对象的具体销毁时刻 |
| Worklet Capture、Picture、SkPath、场景内 SkImage | 记录活动和候选投影引用，重复句柄去重。丢弃旧场景时减少应用引用 | Worklets mapper 内部寿命及原生 Picture、图片的实际字节 |
| 解码图像、Export pin | Benchmark 使用同一 Ledger。图像驻留按 decode 栅格估算，冻结导出另外持有。删除只撤销正常画布引用，作业结束释放 pin | 已提交录制使用的引用和 GPU 驻留归属 |
| Export Snapshot | 作业持有冻结快照，开始 offscreen 录制后转换阶段；成功、失败、取消最终释放。引擎原有单作业和像素预算继续控制准入 | 离屏 GPU 实际字节及先于取消请求的原生完成边界 |
| Raster Cache／Recording／GPU Texture | 已有按代际和请求范围可见的栅格淘汰、请求取消与原生录制异常隔离，现有采样可读应用预算和队列占用 | 逐记录、逐纹理引用、提交后至 GPU 完成和旧代际退休的统一 Ledger 接线 |
| History／Native Host／媒体 | 现有历史和 Native route 按引擎和会话拥有其引用；Native 编辑退出依赖目标呈现 | 统一的 History、Native、媒体、动画持有者和原生字节计量 |

资源可在 active、pending、in-flight 及 retired 同时持有。某个 holder 离开后仍可能有其他合法 holder。Renderer 正常 `recording.dispose` 释放的是所选后端允许释放的 wrapper；submit 成功或队列暂空不能充当资源退休或画面呈现信号。GPU 和 Surface 代际的公开证据继续使用现有探针。未观察到的字节在 Ledger 用空值记录，缺失代际交由上游实际 owner 明确补充。[场景资源承接](../../packages/react-native/src/scene-resource-lifecycle.ts) · [图像预算和 pin](../../packages/react-native/src/sdk-image-cache.ts)
