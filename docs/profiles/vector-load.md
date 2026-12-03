# B02 Standard 与 B06 High Refresh

Benchmark 的入口列表可滚动。选择 **B02 Standard** 或 **B06 High Refresh** 后，画布使用公开 CanvasEngine、GraphiteView 和视口索引。**Run 25 s pan and zoom** 启动固定回放。前 5 秒从起点进入第二块网格，随后在三个位置间缩放和平移，25 秒后返回起点，画布仍可接受真实手势。

| Fixture | 全文档元素 | 初始视口矩形 | 绑定到端口的固定连线 | 正常档验收 |
|---|---:|---:|---:|---|
| B02 | 10,000 | 1,000 | 40 | 主流 60 Hz 的常规图元、索引和 warm pan/zoom |
| B06 | 1,000 | 100 | 10 | 支持 120 Hz 的设备及该简单场景 |

两个负载均使用 640 × 560 的初始世界视口。矩形为固定网格、纯色和正常画质；其余矩形分布在随平移可到达的网格。所有边绑定到首块网格内相邻矩形的相向端口。场景无网络资源。相机缩放按画布宽度计算以保持普通屏幕中的世界覆盖一致。[Fixture 生成和相机路径](../../apps/benchmark/src/fixtures/vector-load.ts)

| 序列化 fixture | 解压后 JSON SHA-256 |
|---|---|
| [B02 JSON](../wp/WP00/P0/evidence/b02-fixture.json.gz) | `d82a925dae38b85af8221ad56713bf16538fbd04c3515f9a524dc136ecbbc16b` |
| [B06 JSON](../wp/WP00/P0/evidence/b06-fixture.json.gz) | `d9efef4043d4eefb7eae4c2298a1af3993714d5c15c5735c3a3e31f2a80d5312` |

## 验收边界

固定负载测试检查文档数量、初始形状数、有效绑定端点、相机到达中间位置及最终返回。Android API 36 模拟器和 iOS 27.0 模拟器的 Release 构建都从实际应用入口启动两个场景。四次回放均约 25 秒，回放中的画布与初始画布不同，结束时位置、缩放和画布像素均回到起点。[四轮回放与画布截图](../wp/WP00/P0/evidence/b02-b06-release-replay.json)

正式 P0 仍需在对应真机档位采集实际有效帧、输入到可见反馈和资源，各运行至少五次。[设备预算](../wp/WP00/P0/release-profile.md)
