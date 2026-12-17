# 封版加急集成恢复锚点

更新日期：2026-12-17（Asia/Shanghai）

## 基线与分支

- 统一基线：`origin/main`，提交 `199d9c79a7d343bdc68235973601159a86b2ca10`
- 集成分支：`feat/dec18-rc-integration`
- 主工作区 `feat/y08-design-quotes-main` 和 `prototypes/reference/` 保持未改。
- 当前集成迁移头：`0006_merchant_catalog`。T5 应从 T2 提交 `d7e15f8` 继续并新建唯一 `0007`。

## 已完成提交

- T1 用户演示下单：`0e2d77a273a7582ca24e41f10edc562f01705d7c`
- T2 商家 API 与 `0006`：`d7e15f83`
- T3 试穿升级：`b5836e2688f5566a1200630b29a8aede81c00f7d`
- T4 商家后台：`6bf073e59588c71622611d38edefb706a790b5c0`
- T6 模型搭配适配：`6a1ba7d32c8da12b47c5b1d348faa0308efa52b6`
- T7 测试素材：`25c2e0da5c8b86ec7e98d79f3de9722d1a052c09`

## 集成完成

- `api/main.py` 挂载商家路由，并在应用启动时执行 `seed_catalog(session_factory)`。
- `web/src/main.tsx` 只在 `/merchant` 动态加载商家界面，构建输出中 MerchantConsole 与 App 分开。
- `web/src/App.tsx` 在「我的」加入订单历史；定制工艺映射到试穿衣片，并将同一 appearance 传给试穿渲染与海报取帧。
- 商家后台侧栏、浅色内容区和统计卡向 `prototypes/reference/index.html` 商家界面的视觉方向靠齐。原型文件未修改。
- 旧后端目录测试改为更新隔离数据库中的商家目录记录，符合数据库优先读取行为。

## 验证记录

- API：`uv run --locked pytest`，66 passed。
- API：`uv run --locked ruff check .` 与 `uv run --locked ruff format --check .` 通过。
- Alembic：`uv run --locked alembic heads` 输出单头 `0006_merchant_catalog (head)`。
- Web：`pnpm lint`、`pnpm typecheck`、`pnpm test`（99 passed）、`pnpm build` 通过。
- 测试素材：契约 JSON 里的 11 个唯一 PNG URL 均有文件。
- 未做真机相机、微信浏览器、局域网 HTTPS 或模型密钥实调。

## 当前状态与下一步

- T5 Agent 正在 `/tmp/yunglow-t5`，分支 `feat/custom-embroidery-text`，基于 T2 的 `d7e15f8`。已提醒其提交必须保留 T1 的 `OrderCheckout`，主集成时处理 `DesignPanel` 重叠改动。
- 收到 T5 提交后，将其变基/挑拣到集成分支，解决 `DesignPanel`、models/routes 与新增 `0007` 迁移差异。
- 重跑 API 全套、web lint/typecheck/test/build、单迁移头、空库升级和重启查单。
- 检查 `git status`、`git diff --check`，提交共享入口集成；然后整理 Claude Code 后续提示词。
