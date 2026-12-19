# 共用契约样例

本目录所有文件均为隔离测试数据，不是授权商品、真实价格或模型实调结果。字段以 `docs/02_API与数据字典.md` 为准，金额使用人民币整数分，时间使用 UTC ISO 8601。

- `products.json` 提供一个测试款、两个测试颜色和一个预设工艺，供选款接口和前端并行开发。
- `sku.json` 是其中蓝色 SKU 的单体示例。
- `design.json` 将选款输入保存成不可变方案，并供报价样例引用。
- `selection.json` 对应设计和搭配请求输入。
- `quote.json` 表示 10000 分基础价加 500 分工艺费。
- `outfits.json` 是按文字检索样衣的旧版兼容请求与规则响应，不可据此下单。
- `stylist-recommend.json` 是智能搭配 Agent 多轮推荐（`POST /api/v1/stylist/recommend`）与定向微调（`POST /api/v1/stylist/refine`）的完整契约样例，含试穿 ID、造型建议、替代色与评分明细，样衣不可直接下单。
- `advice.json` 是规则建议的响应形状。
- `order.json` 是演示订单及下单时保存的商品快照。
- `scenes.json` 提供发现 Feed 使用的隔离 AI 灵感场景和测试 SKU 热点。
- `feed.json` 展示 Feed、可解释理由及幂等 like 事件的请求响应。

本目录中的每个 JSON 都是隔离测试数据，不是授权商品、真实报价或模型实调结果。图片 URL 是占位路径，不包含图像文件。
