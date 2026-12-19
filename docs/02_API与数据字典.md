# P0 接口契约与数据字典｜评审草案 v1.1

改动接口的认领人同步契约和样例，消费方核对类型，主开发统筹兼容性。以下超时、版本和会话策略为建议实现值。所有例子仅属隔离测试库。

跨端共用样例存放在 [contracts/examples/](../contracts/examples/)，由 Y01 首次交付。所有样例明确标注隔离测试来源，不能当作授权商品、真实报价或模型实调结果。目录、客户端与契约变更流程见[工程规范](08_项目框架与工程规范.md)。

## 边界和返回约定

同源 /api/v1，JSON UTF-8。表内对象直接返回，列表包为 {items:T[],next_cursor:ID|null}，列表可带 cursor、limit（默认 20，1–50）。读取和更新 200，新建 201，删除 204。默认需用户会话 U，/merchant 下需商家会话 M，两个登录端点公开。服务端签发独立 HttpOnly、SameSite=Lax Cookie，HTTPS 下 Secure，写入校验 Origin。角色、用户和店铺由会话推导，禁止客户端指定。订单归属越界返回 404。登录限速，密钥只存服务端环境。

错误统一为 {"code":"REQUOTE","message":"报价已变化，请重新确认","request_id":"r1","retryable":false}。400 BAD_CURSOR，401 LOGIN_REQUIRED，403 FORBIDDEN，404 NOT_FOUND，409 VERSION_CONFLICT / REQUOTE / IDEMPOTENCY_CONFLICT / SOLD_OUT / REVIEW_REQUIRED，422 INVALID_INPUT（含未知写字段、非法组合），429 RATE_LIMIT，503 UNAVAILABLE。503 或请求结果未知时，同单沿用原键重试。409 重新读数据，报价变化须重新确认。模型故障按下文返回 200。

手机和大屏使用同一用户接口。首次进入自动建立匿名 U，无注册表单。设备之间不复制 Cookie 或同步方案。大屏体验使用独立浏览器配置，与后台隔离。PC 仅通过 M 权限读取本店订单。

Y09 使用 `GET /feed` 提供手机与大屏共用的隔离测试灵感列表，通过 `POST /events` 接收幂等的 like/skip。场景样例为 AI 灵感测试数据，热点只引用测试 SKU。每个被喜欢场景与候选的同一标签重合加 3 分，再按 `scene_id` 升序打破平分；展示原因说明命中的标签。已提交事件的场景不再进入该用户后续 Feed。首次写入返回 201，同一事件重放返回 200。分页游标包含用户事件修订号，排序状态变化后旧游标返回 `BAD_CURSOR`。该规则用于首版可解释联调，不代表生产推荐模型。

## 接口表

| 方法与路径 | 输入，省略代表无正文 | 成功体与副作用 |
|---|---|---|
| POST /sessions | {} | {user_id}，有会话则复用，首次 201；刷新不换用户 |
| DELETE /sessions | | 204，撤销当前 U 并清除其 Cookie，不删除订单，不影响 M |
| GET /products | 可选 cursor、limit | 可展示的授权 Product 列表，供直接进入定制或试穿时选款，不依赖 Feed |
| POST /merchant/sessions | {account,password} | {merchant_id}，校验失败 401 |
| DELETE /merchant/sessions | | 204，撤销会话 |
| GET /feed | 可选 cursor、limit | Scene 列表，热点附 SkuSummary，按当前用户排序并给 reason |
| GET /products/{id} | | Product，含 skus:Sku[] 和 crafts:Craft[]，仅已授权可展示数据 |
| POST /events | Event 输入字段 | {event_id,revision}，重复 ID 不重算，点赞后重新取首页 |
| GET /me/profile · PUT /me/profile | PUT 全量 Preferences | Preferences，设置显式偏好 |
| DELETE /me/profile | | 204，清显式和推断偏好，旧事件不再计分，保留收藏和订单 |
| GET /me/favorites | 可选 kind | Favorite 列表 |
| PUT · DELETE /me/favorites/{kind}/{id} | | PUT 返回 Favorite，删除 204，均幂等 |
| POST /designs · GET /designs/{id} | POST 传 Selection | Design，服务端核可生产组合，GET 限本人 |
| POST /quotes | {design_id} | Quote，校验当前授权、价格、库存、选项 |
| POST /stylist/outfits | 匿名会话，description 去空白后 1–300 字，limit 可选整数 1–6，默认 3 | 200，兼容版单轮文字选搭（已修复否定语义、颜色绑定、模型优先级与目录校验）。不创建方案或订单 |
| POST /stylist/recommend | 匿名会话，`message`（1–500字）、可选 `conversation_id`、`limit`（1–6，默认3）、`constraints`、`request_key` | 200，智能搭配 Agent 推荐（首轮建会话或续聊），返回结构化穿搭组合、造型建议、试穿 ID 与规则回退标识 |
| POST /stylist/recommend/stream | 同 `POST /stylist/recommend` | 200，`text/event-stream` SSE 流式推送（`meta` / `status` / `tool_start` / `tool_end` / `reply_delta` / `result` / `done`），`result` 与普通 JSON 响应完全同构 |
| POST /stylist/refine | 匿名会话，必传 `conversation_id`、`message`，可选 `target_outfit_id`、`target_rank`、`locked_items`、`constraints`、`action` | 200，多轮定向调整（锁定单品、换色、正式度微调、换一批、回滚上一版） |
| POST /stylist/refine/stream | 同 `POST /stylist/refine` | 200，`text/event-stream` SSE 流式多轮调整，流内异常自动回退规则并保证 `result` 合法 |
| GET /stylist/outfits/{outfit_id} | | 200，查询本人历史推荐的单套穿搭完整快照（越权返回 404） |
| GET /stylist/conversations/{conversation_id} | | 200，查询本人多轮对话消息历史、活跃约束上下文与最新方案（越权或过期返回 404） |
| DELETE /stylist/conversations/{conversation_id} | | 204，删除本人指定对话及其历史方案，供新对话或门店清场使用 |
| GET /stylist/capabilities | | 200，返回智能搭配运行时、模型配置状态（无密钥）、样衣库统计、21 色与品类覆盖及已注册工具清单 |
| POST /stylist | Selection，scene_id 可省略 | Advice，服务端校验当前商品、SKU、工艺和已发布场景后保存建议 |
| GET /stylist/{id} | | 本人 Advice，其他用户不可读 |
| POST /orders | {quote_id}，必传 Idempotency-Key | 新建 201 或重放 200，返回 Order |
| GET /orders · GET /orders/{order_no} | | 本人 Order 列表或单条 |
| GET /merchant/products · GET /merchant/scenes | | 本店 Product 列表（含授权状态）或 Scene 列表（含草稿、审核信息） |
| PATCH /merchant/products/{id} | {version,changes}，见下 | 更新后 Product，版本冲突 409 |
| PUT /merchant/scenes/{id}/review | {version,hotspots,status} | Scene，写审核人和时间，发布前复核，失败 409 |
| GET /merchant/orders · GET /merchant/orders/{order_no} | 列表可按 order_no 精确过滤 | 本店 Order 列表或详情，读取同一历史快照 |
| GET /merchant/stats | | {published_count,demo_order_count}，本店累计整数，不计真实销量 |

当前开发分支支持 `/designs`、`/quotes` 与用户侧 `/orders`，均按当前目录中的 SKU 校验商品、库存及可选工艺，价格由服务端计算。订单不代表企业定价、真实库存预留、支付或履约。请求与响应可对照 [order-request.json](../contracts/examples/order-request.json) 和 [order.json](../contracts/examples/order.json)。

演示订单接受 1–128 字符的非空白 `Idempotency-Key`；换键重放也登记这个键，之后不可配另一张报价。已写入订单不受报价过期或目录改价影响。新建时库存不足为 `SOLD_OUT`，报价过期、授权或工艺变化、商品版本或金额不符为 `REQUOTE`。订单列表按创建顺序倒序，`next_cursor` 为最后一项的订单号，非本人或未知游标报 `BAD_CURSOR`（400）；详情越权仍为 404。

Y17 认领人首次按授权清单导入商品和场景草稿。changes 仅允许非空子集 name（已授权款式展示名）、fabric、skus（按 sku_id 指定 color_name、swatch_hex、base_fen 的变更）、crafts（按 craft_id 指定 extra_fen、enabled 的变更），ID 必须属于本款。色卡校正必须与获授权的实拍及试穿纹理一致。更换实物颜色需另备对应 SKU 和素材，不允许仅修改色值代替。整单元事务更新，product.version 加一。更名、影响外观或绑定时关联场景退回 draft，重审前隐藏。改价从当前 SKU 重新投影，禁改历史。Feed 仅读取已发布视图，服务端校验发布条件。

Y05 目录只读：列表和详情仅展示授权已发布的商品，列表按 `product_id` 升序，`limit` 默认 20（最大 50），非空 `next_cursor` 指向本页最后一个商品；游标对应商品不再可见时返回 `BAD_CURSOR`，从第一页重读。目录内 `find_sku(sku_id)` 返回同次目录读取的 (Product, Sku) 或空，供定制、报价和新建演示订单共用。

目录可用服务端环境变量 `YUNGLOW_CATALOG_DIR` 指向受控只读目录，文件为 `products.json` 与 `scenes.json`，均含 `items` 数组。真实商品须有明确的 `authorized: true`、`status: published` 和内部授权编号；真实场景须有内部授权编号、发布审核人及带时区的审核时间。审核和授权凭据编号不出现在读接口。服务端不从上传内容产生授权状态，也不从热点采信价格。场景只有全部热点合法且引用同一目录当前可展示 SKU 才进 Feed，重复 SKU 或重复坐标均视为无效。未确认企业商品清单、素材授权、场景审核前，不向该目录导入真实数据。

不配置目录时，只有 `APP_ENV=dev/demo/test` 会使用仓内隔离样例，公开响应的商品与场景含 `is_test_data: true`；其他环境无目录即返回空目录。明确配置的目录读取失败时不回退样例。本卡不引入第二套数据库或商家写接口；后续 Y17 写路径应复用同一发布校验。

## 字段字典

ID 均为非空不透明字符串，实体主键唯一，同名引用指向相应主键。text 为非空文本，int 为整数，bool 为布尔值，time 为 UTC ISO 8601，? 表示可空或省略，[] 为数组。金额为非负整数人民币分，单件，时间按服务端判定。所有用户私有实体内部附 user_id，商家实体附 merchant_id，均不接受外部写入。内部证据和审核人仅 M 可见。

| 对象 | 字段与约束 |
|---|---|
| Product | product_id:ID，name、fabric:text，version:int≥1，authorized:bool，status:draft/published/rejected，is_test_data:bool，rights_ref:ID（内部授权凭据），skus、crafts 见接口表 |
| SkuSummary | sku_id、product_id:ID，color_name:text，base_fen:int，photo_url:text（授权实拍），image_kind 固定 real_photo |
| Sku | SkuSummary 加 size、swatch_hex（#RRGGBB）、texture_url:text，stock:int≥0，allowed_craft_ids:ID[]。颜色规格由 SKU 唯一确定，纹理仅供预览 |
| Craft | craft_id:ID，name、position、overlay_url:text，extra_fen:int，enabled:bool。仅允许 SKU 白名单内已启用项。overlay_url 表示预设纹样或刺绣图 |
| Scene | scene_id:ID，image_url:text，image_kind 固定 ai_inspiration，tags:text[]，hotspots:Hotspot[]，status:draft/published/rejected，is_test_data:bool，version:int，reason:text?（动态），内部 rights_ref:ID、reviewer_id:ID?、reviewed_at:time? |
| Hotspot | x、y 为原图左上起算的 0–1 小数，sku_id:ID。读时附 sku:SkuSummary，写时不得附价格、属性或实拍。至少一个有效热点才可发布 |
| Preferences | colors、styles、occasions:text[]，budget_max_fen:int?。空数组代表不限 |
| Event | event_id:ID，type:like/skip/dwell/save/product_click/cart/purchase，scene_id:ID，sku_id:ID?，dwell_ms:int? 仅停留必填且非负。服务端附 created_at:time、revision:int，purchase 只允许订单服务在有场景时产生，同一订单只记一次。无场景订单不写场景事件，商家计数按订单表统计。演示购买不强化个人喜好 |
| Favorite | kind:scene/product/design/advice，target_id:ID，created_at:time，按用户、类型、目标联合唯一。私有对象须属本人 |
| Selection | sku_id:ID，craft_id:ID?（空表示无附加工艺），scene_id:ID?。场景若有须为已发布场景且热点绑定同款；文字刺绣可选提供 embroidery_text（1–8 个中文、英文字母或数字）、embroidery_position（left_chest/sleeve）、embroidery_color（warm_gold/ivory/dark_brown），三项需与已选工艺一并提供 |
| Design | Selection 加 design_id:ID、product_version:int、created_at:time，保存后不可原地修改，修改生成新方案 |
| Quote | quote_id、design_id:ID，product_version、base_fen、extra_fen、total_fen:int，currency 固定 CNY，expires_at:time，建议 15 分钟；extra_fen 为预设工艺费加文字刺绣固定 800 分 |
| Advice | advice_id:ID，selection:Selection，hair、makeup、accessories、reason:text，source:model/rules，fallback:disabled/timeout/upstream/invalid/null，仅模型成功为 null，created_at:time |
| Order | order_no:text 全局唯一，quote_id:ID 唯一，created_at:time，is_demo 固定 true，status 固定 demo_created，snapshot:Snapshot，内部保留 merchant_id、user_id、幂等键和请求摘要 |
| Snapshot | product_id、sku_id、design_id:ID，name、fabric、size、color_name、swatch_hex、photo_url:text（不可覆盖资产地址），craft_id:ID?、craft_name、position:text?、embroidery_text、embroidery_position、embroidery_color:text?，product_version、base_fen、extra_fen、total_fen:int，currency:CNY。逐值复制，不动态回查 |

## 智能搭配 Agent 与文字选搭

提供两套同源匿名会话接口，均严格基于仓库 `web/public/garments/catalog.json` 千件真实羊绒样衣目录，严禁编造样衣 ID、价格、库存或面料克重，所有样衣组合 `sample_only` 恒为 `true`，未绑定商家 SKU 时不得报价或下单：

1. **多轮智能搭配 Agent（推荐前端新接入使用）**：`POST /api/v1/stylist/recommend`、`POST /api/v1/stylist/refine`、`GET /api/v1/stylist/outfits/{outfit_id}`、`GET/DELETE /api/v1/stylist/conversations/{conversation_id}`、`GET /api/v1/stylist/capabilities`。完整字段字典、TypeScript 类型、试衣间对接代码和 `curl` 样例见 [智能搭配服务_前端接入指南.md](智能搭配服务_前端接入指南.md) 与 [stylist-recommend.json](../contracts/examples/stylist-recommend.json)。
   - 运行时采用 Pydantic AI（零默认系统工具，仅注册 12 个只读业务工具），支持通过环境变量切换 DeepSeek / Qwen / OpenAI Compatible 模型；模型未配置、停用、超时、预算超限、循环熔断或输出违反硬约束时 100% 自动回退至确定性规则引擎并返回 `200`（`source="rules"`、`fallback` 标注原因）。
   - 多轮会话持久化至 SQLite（迁移 `0009_stylist_conversations`），按匿名用户 `user_id` 严格隔离，跨用户访问返回 `404 NOT_FOUND`，支持 `request_key` 幂等防重放及“还是之前那套好”版本快照回滚。
2. **兼容版单轮文字选搭**：`POST /api/v1/stylist/outfits` 保持既有请求与响应形状不变（对照 [outfits.json](../contracts/examples/outfits.json)），底层已同步升级否定作用域识别、槽位颜色绑定、模型优先融合及样衣目录容错校验（缺字段条目安全跳过，目录完全不可用返回 `503 CATALOG_UNAVAILABLE`）。
- 用户消息与穿搭方案保存在隔离会话表内（按 `STYLIST_CONVERSATION_TTL_HOURS` 过期，门店清场撤销匿名会话后新用户完全不可读），不涉及支付或真实订单写入。此服务与按已选商品生成单品建议的 `POST /stylist` 保持独立兼容。

## 联调样例与不变量

~~~json
{
  "GET /products": {"items":[{"product_id":"test-p","name":"测试圆领","fabric":"测试面料","version":3,"authorized":true,"skus":[{"sku_id":"test-blue-M","product_id":"test-p","color_name":"测试蓝","base_fen":10000,"photo_url":"/test/photo.png","image_kind":"real_photo","size":"M","swatch_hex":"#305A83","texture_url":"/test/texture.png","stock":1,"allowed_craft_ids":["test-leaf"]}],"crafts":[{"craft_id":"test-leaf","name":"测试叶纹","position":"左胸","overlay_url":"/test/leaf.png","extra_fen":500,"enabled":true}]}],"next_cursor":null},
  "PATCH /merchant/products/test-p": {"version":3,"changes":{"name":"测试圆领新版"}},
  "POST /stylist": {"sku_id":"test-blue-M","craft_id":"test-leaf"},
  "POST /designs": {"sku_id":"test-blue-M","craft_id":"test-leaf","scene_id":"test-s1"},
  "201 design": {"design_id":"d1","sku_id":"test-blue-M","craft_id":"test-leaf","scene_id":"test-s1","product_version":3,"created_at":"2026-12-17T02:00:00Z"},
  "POST /quotes": {"design_id":"d1"},
  "201 quote": {"quote_id":"q1","design_id":"d1","product_version":3,"base_fen":10000,"extra_fen":500,"total_fen":10500,"currency":"CNY","expires_at":"2026-12-17T02:15:00Z"},
  "POST /orders": {"quote_id":"q1"},
  "201 stylist rules": {"advice_id":"a1","selection":{"sku_id":"test-blue-M","craft_id":"test-leaf","scene_id":null},"hair":"低马尾","makeup":"淡玫瑰色唇妆","accessories":"银色耳钉","reason":"低马尾露出领口线条，银色耳钉与测试蓝协调，测试叶纹刺绣作为局部点缀。","source":"rules","fallback":"disabled","created_at":"2026-12-17T02:00:00Z"}
}
~~~

样例中改名为独立用例，使用原始版本 3 执行，成功后版本为 4。搭配请求示范直接选款，订单请求示范从热点进入。列表仅截取单色测试款，不用于 T01 达标。

1. 写单示例头 Idempotency-Key 为 test-k1。先按用户和键查旧结果，同键同载荷直接重放，异载荷拒绝。同用户同报价换键仍返回原单。新单在 SQLite 文件单事务内重查授权、归属、版本、库存、有效期和金额，失效返回 REQUOTE 或 SOLD_OUT。唯一约束兜底并发，提交后才响应，失败全回滚。演示库独立，不扣真实库存、不触发支付或履约。
2. Feed 两视图共享候选和游标。固定测试中同标签点赞每项加 3 分，同分按 scene_id，已提交 like/skip 的场景从当前用户后续候选中移除，同款仅一款时仍展示不同场景。排序版本变化丢弃旧游标，reason 明示命中标签。仅为测试基线。
3. 搭配由服务端解出商品、真色和工艺。存在 scene_id 时核验已发布且绑定同款，再使用场景标签。缺省时仅按商品方案给建议，不编造场景。建议上游限时 3 秒，无配置直接规则，超时、非成功、空字段或非法输出均回退。前端显示“规则建议”和原因，切换选择后忽略过期响应。不得用建议写回商品。`Advice` 按用户持久化，读取时校验所有权。
4. 本地组件输入 Selection、Sku、Craft?、刺绣文字选项、品牌和商品名。试穿组件按 sku_id 加载本地锚点与纹理，输出 ready/denied/lost/stopped 和用户主动生成的 PNG Blob。页面离开时调用 stop，释放轨道和临时 URL。海报渲染品牌、商品、色、工艺、刺绣文字与“试穿效果示意”，附图按来源标注。手机由用户点击分享文件，桌面下载。无实时视频、海报或照片上传端点。手机轻量与门店大屏共用以上契约。推理设备、帧率和降级状态仅作本地诊断，不改 Selection 或订单。
5. 大屏结束体验先停相机、清画布与内存中的选择、建议、海报和用户缓存，忽略迟到响应，再撤销 U。成功后才能开启新会话。网络失败保持遮挡、提示重试，刷新或后退仍须先检查未完成退出状态，不得恢复上一位内容。下载到本机的文件由现场人员另行清理。

## P1 GPU 高清照片边界

当前不新增接口。若启用，另行评审单独同意、本人设计与版本绑定、异步任务状态（等待、生成中、成功、失败、取消、过期）、超时和删除语义。输入仅限用户选定的单张照片与获准商品资源。结果仅本人可取，标注静态示意，禁止旧任务覆盖当前设计。撤销或删除后迟到结果也不可读。禁止将人像写入日志、事件、订单、商家后台或默认训练集。
