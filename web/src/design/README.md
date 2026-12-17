# Y14a｜直接选款与服务端报价

基于 [Y02 前端草稿 #13](https://github.com/kkkkikun/yunglow/pull/13)，按其现有的 `src/` 布局放置。本模块不修改 Y02 的导航、全局样式、相机或后端。在确认入口所有权后，由 Y02 / 集成维护者将组件挂到直接选款入口（目标 `/design`），并按照片来源接入静态资源。组件可在不请求发现 Feed 或开启相机时单独挂载。

```tsx
import { DesignPanel } from './design/DesignPanel'

;<DesignPanel
  initialSkuId={selectedSkuId}
  onSaved={(design) => setLatestSavedDesignId(design.design_id)}
  onTryOn={(preview) => openTryOn(preview.sku.sku_id, preview.craft?.craft_id)}
/>
```

所有 props 均可省略。没有试穿回调时不会出现试穿按钮。需要从已保存方案重开时单独传入 `savedDesignId`；它用于进入页面时加载，不应在 `onSaved` 回调中立刻回写同一次挂载的入口参数，否则会重开并取消这次报价。更换现场体验会话时须卸载旧组件，待旧会话撤销后再挂载新的实例。若同页已有会话初始化，先等既有初始化结束，再挂载组件，避免首次建会话的并发请求。

- 目录不是前端样例副本：只读 `/api/v1/products`，只显示目录可售 SKU 和当前 SKU 允许且启用的工艺。当前预览仅展示色卡、素材（如目录同源图可用）、颜色、尺码和工艺选项，不宣称是实时衣片试穿。
- `POST /designs` 只提交 Selection。修改后保存新快照，不覆盖旧快照；同选择同版本可用已有快照重新报价。随后 `POST /quotes` 只发送 design_id，页面金额仅格式化服务端 total_fen。
- 换 SKU、改工艺、重新加载或离开时，取消并隔离旧请求/响应。已到达服务端的旧保存仍可能落库，不宣称能由浏览器回滚写入。版本冲突必须先重新读取目录再由用户重新确认。
- 当前 Y08 对场景绑定未实现（非空 scene_id 返回 422）；这里只交直接选款，场景及真实目录兼容依赖独立联验。隔离目录带测试标记；无图不从外网补图。生产入口、Y05 真实授权商品、Y06 实时衣片和真机 T07/T17 均未验收。

### 验证

Node 22.21.1、pnpm 10.30.3：

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

实际浏览器联验：在临时 Vite 页单独挂载该组件，经同源代理访问真实 FastAPI 和空白 SQLite 迁移库。Chrome for Testing 151，分别用 390×844 / 1280×720 视口，验证两色选择、工艺、保存与服务端价格、同会话重开、不同会话 404、变更隔离商品目录版本后的实际 409 与刷新重报。视口验证不是手机真机认证。
