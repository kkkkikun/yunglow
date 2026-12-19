# YUNGLOW 暖绒

**从一张喜欢的穿搭图，到一件能按报价定制的羊绒衫。**

暖绒是为鄂尔多斯羊绒企业设计的 AI 购物体验。我们想解决两个问题。顾客看到喜欢的穿搭，怎样知道哪一件真能买、换个颜色穿上好不好看？商家收到定制需求，怎样知道顾客最后确认的是哪一款、哪种工艺、多少钱？

> **当前 Web 界面**　仅使用答辩版 `ca5dad7` 的首页、分类、试衣间、衣橱、我的、穿搭灵感、购买弹窗和大屏。旧的 `/studio` 与 `/merchant` 页面已撤下。答辩版和上次混合界面分别保留在 `ca5dad7` 和 `ddf0abe`。

## 本机启动与体验

在 WSL 或 Linux 安装 uv、Node 22.21.1、pnpm 10.30.3 和 curl，在仓库根目录执行 `bash scripts/dev.sh`。脚本安装锁定依赖、迁移本工作树的数据库并启动前后端，按 Ctrl+C 停止。默认使用本机 Web 18373、API 18380，可通过 `WEB_PORT` 和 `VITE_API_PORT` 指定空闲端口。请不要同时运行下方的分步启动命令。

| 入口 | 可用操作 |
|---|---|
| [首页](http://127.0.0.1:18373/) | 手机浏览精选，电脑通过「浏览系列」选款。进入商品详情，在「直接购买」弹窗获取报价、确认演示下单。只使用当前可售 SKU，不会扣款或发货 |
| [试衣间](http://127.0.0.1:18373/#try-on) | 七款实拍、千件样衣、同色搭配、实时镜头和本机照片预览。试穿方案保存在当前浏览器，样衣可下载意向清单 |
| [大屏](http://127.0.0.1:18373/#display) | 设置扫码地址、主题和工作模式。现场试穿支持挥手换款，结束或空闲 90 秒后回到橱窗。大屏会切换匿名会话，建议使用独立浏览器配置文件 |

### V2 待决定的接口与界面

| 事项 | 现有能力 | 缺口 |
|---|---|---|
| 商品与试穿样衣 | `GET /api/v1/products` 提供商品和 SKU，`/garments/catalog.json` 提供样衣 ID | 无确切映射。商品进入试衣间仅展示参考款，样衣不能直接按商品报价。需决定绑定哪些 SKU、如何维护和展示多色多尺码 |
| 分类 | 当前根据商品名称推断品类与性别 | 目录缺少结构化性别、品类、新品标记，部分筛选会为空 |
| 自定义款式 | 队友弹窗仅在页面内存中保留图片或描述。`POST /api/v1/designs` 仅处理已有 SKU、工艺和刺绣等结构化选项 | 需决定做意向收集、商家参数选择，还是另接生成服务。图片和描述目前不上传、不计入订单 |
| 用户业务 | `/api/v1/orders`、`/api/v1/me/profile`、`/api/v1/stylist`、`/api/v1/me/favorites` 已有接口，商品收藏已接 | 缺订单历史、偏好、智能建议、已存设计与建议的 V2 交互。穿搭灵感与智能搭配建议分开 |
| 商家 | `/api/v1/merchant/*` 和客户端保留，`bash scripts/dev.sh --merchant` 可设置本次 API 登录信息 | 队友版无商家页面，暂不提供后台网页 |
| 海报与高清试穿 | 保留本地海报工具与可选[工作进程](tryon-worker/README.md) | 缺 V2 画面合成、分享与高清单独同意入口。实时视频与普通照片留在浏览器 |

以下为产品规划和开发参考，当前可操作范围以上表为准。

## 跟着一位顾客走一遍

下面用一件圆领羊绒衫举例，款式、颜色和工艺仅作说明。

1. **发现喜欢的穿法。** 顾客在手机上刷到一张冬日通勤搭配图。点个赞，下一屏出现更多通勤搭配，并说明推荐原因。她也可以切到双列比较，或直接选款。
2. **找到真实商品。** 点图中衣服的热点，打开商家授权的实拍、面料和价格。AI 图用来表达穿搭灵感，能选哪些颜色、能否刺绣、怎么收费，都由商家提供。
3. **做出自己的版本。** 她把米白换成驼色，加一个袖口纹样，立即看预览和新报价。打开手机相机，正面转肩，看看领口和图案跟随效果。再点一下，查看发型、妆造、配饰建议和搭配理由。
4. **做决定。** 她可以把试穿海报发给家人，也可以直接确认报价、提交演示订单。商家在电脑上输入单号，看到她确认的配色、工艺和金额。明天改价，这张单仍保留原价。

**设计时请始终检查一件事**　顾客刚选的那件衣服，从预览、试穿、搭配、海报到订单，是否一直是同一款、同一颜色和工艺？切换选择后，旧报价和旧建议都不能覆盖新选择。

## 一套服务，三种使用场景

| 场景 | 我们要现场证明什么 |
|---|---|
| 手机 H5，主要入口 | 没想好买什么可以从灵感出发，有目标可以直接定制。两条路径都能在手机上完成下单 |
| 门店大屏 | 复用浏览器试穿页，用独立会话换色、转肩、生成海报。结束时关闭摄像头并清屏 |
| PC 商家后台 | 商家维护商品和价格，按手机订单号查同一笔订单。无需把顾客照片传到后台 |

首版以 **1 款授权商品、2 个真实颜色、1 项可生产工艺、6–8 张审核场景** 为验证目标。自由文字刺绣和多款切换待企业确认。实时试穿是浏览器本地 2D 示意，不能预测尺码。外部模型失效时标明规则建议。演示订单不支付、不履约。

## 三种试穿怎么选

| 试穿方式 | 适合什么场景 | 首版范围 |
|---|---|---|
| 手机轻量实时试穿 | 自己对着前置镜头比较颜色与工艺 | P0，本地处理，目标 ≥15 FPS |
| 门店大屏实时试穿 | 顾客站在镜头前，由导购操作 | P0，电脑本地运行，可用本机 GPU 加速，目标 25–30 FPS |
| GPU 高清照片试穿 | 在个人设备选一张照片，异步生成静态造型参考 | P1，需单独同意，默认关闭 |

两种实时模式都保留 CPU 路径，视频不上传。帧率是待测目标。手机卡顿时先降低计算量或回到商品预览，不会自动上传人像。详见[顶层规划第 4 节](docs/YUNGLOW_暖绒_顶层产品与技术规划.md)。

## 第一轮怎么开始

| 想先做什么 | 第一个能交给队友验证的结果 |
|---|---|
| Y01 后端与数据 | 两色测试商品、统一样例和可重启的服务，让前端能按同一套数据开发 |
| Y02 手机与视觉 | 手机和大屏都能开关相机，分别记录姿态更新帧率、权限与降级结果 |
| Y03 企业对接 | 确认一款商品的授权、色卡、工艺和价格，列出仍缺哪些资料 |

先用隔离样例跑通“选款 → 报价 → 试穿 → 演示下单 → 商家查单”，再用授权资料逐项复验。AI 搭配和分享都要单独验收。技术路线为 React + TypeScript、Python 3.11 + FastAPI + SQLite。本机启动步骤见上文。

## 加入后从哪里开始

1. 先用[文档索引](docs/00_审阅入口.md)定位需要的材料，读[赛题与产品方案](docs/YUNGLOW_暖绒_顶层产品与技术规划.md)和[队友介绍卡](docs/05_队友介绍卡.md)，了解我们要演示什么。
2. 看仓库 Issues 和开放的 PR。挑一件能推进的事，指派自己或留言认领。若还没有合适的 Issue，可从[候选任务](docs/01_任务板与排期.md)提议，也可提出新方向。
3. 对照[依赖表](docs/09_赛题审查与PR拆分.md)确认谁在改同一文件，再按[协作入口](CONTRIBUTING.md)开独立分支。使用 Agent 时先读 [AGENTS.md](AGENTS.md)。

技术实现从[技术选型与开源项目参考](docs/10_技术选型与开源项目参考.md)开始，内含各任务的首版方案、官方资料与性能验证方法。

## 有新想法

已有任务里的小改进直接在原 PR 说明。新方向可以从一句话开始，用仓库 Issues 里的「新想法」模板记录，或在相关 Issue 下讨论。任何队员都能提案、试验和认领。

例如，顾客想给家人挑礼物，能否先试试并排比较两种配色？先用一款商品验证是否更容易选色，再决定要不要改定制页。

15 个实现 PR 和 A/B/C 分工是起点。队伍可按实际发现拆卡、合卡、换人或调整顺序。当前安排看 Issue，已交付能力看合并结果和[验收记录](docs/03_测试验收.md)。涉及其他人正在做的内容时，先按[变更约定](docs/07_PR协作.md)对齐影响范围。

## 后端开发环境

需要 Python 3.11.x 和 [uv](https://docs.astral.sh/uv/)。在仓库根目录运行：

```bash
cd api
uv sync --locked
uv run --locked python --version
cp -n .env.example .env
uv run alembic upgrade head
uv run uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

API 文档位于 `http://127.0.0.1:8000/docs`，健康检查为 `/health`。首次 `POST /api/v1/sessions` 建立匿名会话，`GET /api/v1/products` 返回两色隔离测试商品。SQLite 文件写入仓库内已忽略的 `var/dev.db`。

### 演示定制报价闭环

在 API 已启动后，用隔离测试商品完成选色、保存方案和服务端计价。金额字段由服务端根据商品样例计算，输入中不接受客户端价格。

```bash
api_base=http://127.0.0.1:8000
cookie_jar=$(mktemp)
curl -i -c "$cookie_jar" -H 'Origin: http://127.0.0.1:8000' \
  -H 'Content-Type: application/json' -d '{}' "$api_base/api/v1/sessions"
curl -b "$cookie_jar" "$api_base/api/v1/products"
curl -i -b "$cookie_jar" -H 'Origin: http://127.0.0.1:8000' \
  -H 'Content-Type: application/json' \
  -d '{"sku_id":"test-crewneck-blue-m","craft_id":"test-leaf-embroidery"}' \
  "$api_base/api/v1/designs"
```

从方案响应复制 `design_id`，然后请求报价：

```bash
curl -i -b "$cookie_jar" -H 'Origin: http://127.0.0.1:8000' \
  -H 'Content-Type: application/json' \
  -d '{"design_id":"<上一步返回的design_id>"}' \
  "$api_base/api/v1/quotes"
rm -f "$cookie_jar"
```

测试款的蓝色 M 码加叶纹样例报价为 10000 + 500 = 10500 分，报价有效 15 分钟。此闭环使用隔离样例，不能代表授权商品、企业价格、下单或真实库存预留。

联调检查在 `api/` 目录执行：

```bash
uv run ruff check .
uv run ruff format --check .
uv run pytest
```

## 前端开发环境

需要 Node.js 22.21.1 和 pnpm 10.30.3。在仓库根目录打开终端：

```bash
cd web
nvm use
pnpm install --frozen-lockfile
cp -n .env.example .env.local
pnpm dev
```

`.env.example` 默认连接 API。旧环境如显式启用了 `VITE_USE_MOCK`，请先设为 `false` 并重启前端。开发代理将 `/api` 转发到 `127.0.0.1:8000`。姿态模型和 MediaPipe WASM 均从 `web/public` 本地加载，不在运行时访问 CDN。相机需要 localhost 或受信任的 HTTPS 页面；关闭试穿或离开页面会停止相机轨道。

检查在 `web/` 目录执行：

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

## 局域网 HTTPS

手机浏览器访问局域网服务时，相机等能力要求可信 HTTPS。开发机和手机应在同一局域网，手机也须信任证书签发者，且证书 SAN 包含开发机局域网 IP 或域名。证书与私钥保存在仓库外。以 Caddy 为例，创建仓库外配置文件：

```caddyfile
https://<开发机局域网域名> {
    tls /path/outside/repo/lan.crt /path/outside/repo/lan.key
    reverse_proxy /api/* 127.0.0.1:8000
    reverse_proxy /health 127.0.0.1:8000
}
```

先启动 API，再启动 Caddy。将 `<开发机局域网域名>` 和证书路径换成实际值，并在手机安装证书信任链。代理监听地址及防火墙只开放给可信局域网。API 进程只监听回环地址，Cookie 的 `Secure` 在 `APP_ENV` 不为 `dev` 时开启，写请求需携带匹配站点的 `Origin`。

对外提供 HTTPS 联调前，在 `api/.env` 中设置演示环境及独立数据库：

```dotenv
APP_ENV=demo
DATABASE_URL=sqlite:///../var/demo.db
```

```bash
# API 终端，在 api/ 目录
uv run --locked uvicorn main:app --host 127.0.0.1 --port 8000

# Caddy 终端，配置文件位于仓库外
caddy run --config /path/outside/repo/Caddyfile
```

浏览器可访问 `https://<开发机局域网域名>/health` 和 `/docs`。首次会话创建后，带 Cookie 调用 `/api/v1/products`。按 Ctrl+C 停止两个进程，再运行相同命令即可重启。开发和演示分别设置 `DATABASE_URL`，例如使用 `sqlite:///../var/dev.db` 与 `sqlite:///../var/demo.db`，避免共用数据库。

本地桌面开发可直接使用 `http://127.0.0.1:8000`。`APP_ENV=dev` 时会话 Cookie 不设 `Secure`，部署环境将其设为其他值后 Cookie 自动启用 `Secure`。

跨端 JSON 样例位于 `contracts/examples/`，字段依据 `docs/02_API与数据字典.md`。样例资源路径是占位符，不包含实际图片。开发库默认使用 `var/dev.db`，演示库配置独立 `DATABASE_URL`。迁移使用 Alembic，启动数据库前执行 `uv run alembic upgrade head`。若遇到 `no such table`，先确认当前 `DATABASE_URL`，再对该库执行迁移。若会话 Cookie 未保存，检查 HTTPS 证书信任、`APP_ENV` 和请求 `Origin`。若 SQLite 报数据库锁定，确认同一文件没有被多个开发或演示服务同时写入。不要将数据库或备份加入版本控制。
