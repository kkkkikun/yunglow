# 封版加急集成恢复锚点

更新日期：2026-12-17（Asia/Shanghai）

## 基线与分支

- 统一基线：`origin/main`，提交 `199d9c79a7d343bdc68235973601159a86b2ca10`
- 集成分支：`feat/dec18-rc-integration`
- 当前集成提交：以 `git log -1` 首条为准（`5c57720` 之后含 T9 商家改价退审修复与验收记录提交）；本分支仍为本地集成，未推送未合并。
- 主工作区 `feat/y08-design-quotes-main` 和 `prototypes/reference/` 保持未改。
- 当前集成迁移头：`0007_embroidery_text`，唯一父链为 `0007` → `0006_merchant_catalog`。

## 已完成提交

- T1 用户演示下单：`0e2d77a273a7582ca24e41f10edc562f01705d7c`
- T2 商家 API 与 `0006`：`d7e15f83`
- T3 试穿升级：`b5836e2688f5566a1200630b29a8aede81c00f7d`
- T4 商家后台：`6bf073e59588c71622611d38edefb706a790b5c0`
- T6 模型搭配适配：`6a1ba7d32c8da12b47c5b1d348faa0308efa52b6`
- T7 测试素材：`25c2e0da5c8b86ec7e98d79f3de9722d1a052c09`
- T5 自定义刺绣：`ad0fe82fa43cd0429e7a69b8b5588c7e1cf04fd0`

## 集成完成

- `api/main.py` 挂载商家路由，并在应用启动时执行 `seed_catalog(session_factory)`。
- `web/src/main.tsx` 只在 `/merchant` 动态加载商家界面，构建输出中 MerchantConsole 与 App 分开。
- `web/src/App.tsx` 在「我的」加入订单历史；定制工艺映射到试穿衣片，并将同一 appearance 传给试穿渲染与海报取帧。
- 商家后台侧栏、浅色内容区和统计卡向 `prototypes/reference/index.html` 商家界面的视觉方向靠齐。原型文件未修改。
- T5 热点回调将 `scene_id` 从 Discover 传入 DesignPanel；文字刺绣进入设计报价、订单快照、试穿衣片和分享海报。
- 旧后端目录测试改为更新隔离数据库中的商家目录记录，符合数据库优先读取行为。

## 验证记录

- API：`uv run --locked pytest`，76 passed。
- API：`uv run --locked ruff check .` 与 `uv run --locked ruff format --check .` 通过。
- Alembic：`uv run --locked alembic heads` 输出单头 `0007_embroidery_text (head)`。T5 单独在临时空 SQLite 完成从头升级到 `0007`。
- Web：`pnpm lint`、`pnpm typecheck`、`pnpm test`（101 passed）、`pnpm build` 通过。
- 测试素材：契约 JSON 里的 11 个唯一 PNG URL 均有文件。
- 未做真机相机、微信浏览器或模型密钥实调（本机可信 HTTPS 与无外网命名空间内的局域网 IP 已在 T9 覆盖）。
- T9（2026-12-17 晚）：Chromium 145 本机 HTTPS 走通 360/390/430px 发现→热点→定制→刺绣→报价下单→规则搭配→合成相机试穿→分享探测→1280×720 大屏视口清屏，PC 后台登录/改价/按单号核查，重启 API 双端查同单，无外网命名空间两轮通过。实测发现并修复「仅改价误退全部灵感场景」，回归后 API 77 passed。真机、微信、真实姿态 FPS、真人帧海报与系统分享仍未运行，详见 `docs/03_测试验收.md` 的 T9 记录。真实模型已于同日晚补测通过：网关拒绝 urllib 默认 UA（403/1010），适配层补 `User-Agent: YUNGLOW-Stylist/0.1` 并补回归后，`gpt-5.4-mini` 实调返回 `source=model`（3582ms），API 全量 78 passed。

## 当前状态与下一步

- T5 提交已合入集成分支，`DesignPanel` 冲突已保留订单确认区和刺绣预览。
- API、Web、迁移头已按上文重跑通过；App 场景、试穿与海报接线已提交。集成 worktree 应保持干净。
- 下一步：14:30 前记录候选提交号（`git log -1`）。真机、微信、大屏硬件与真实模型若赛前可补测，仍按 `docs/03_测试验收.md` 的 T9 未测项逐项留证，不以本机合成流或视口模拟代替。
