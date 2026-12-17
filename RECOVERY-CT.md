# 封版加急集成恢复锚点

更新日期：2026-12-17（Asia/Shanghai）

## 基线与分支

- 统一基线：`origin/main`，提交 `199d9c79a7d343bdc68235973601159a86b2ca10`
- 集成分支：`feat/dec18-rc-integration`
- 当前集成提交：`0c66c3ffce07699ddc1d5f84258cdc2ecf9ee23f`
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
- 未做真机相机、微信浏览器、局域网 HTTPS 或模型密钥实调。

## 当前状态与下一步

- T5 提交已合入集成分支，`DesignPanel` 冲突已保留订单确认区和刺绣预览。
- API、Web、迁移头已按上文重跑通过；App 场景、试穿与海报接线已提交。集成 worktree 应保持干净。
- 下一步按计划进行 T9 真机、PC、微信与断网验收，按实际结果更新 `docs/03_测试验收.md` 和 `docs/06_提交与路演.md`。可执行的自动检查已跑完。未实测的设备路径必须保留为未验收。
