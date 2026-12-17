import { useEffect, useRef, useState } from 'react'
import { DesignApiError, loadDesignCatalog, reopenDesign, saveAndQuote } from './api'
import {
  allowedCrafts,
  choose,
  createRequestSlot,
  selectionFor,
  sellableSkus,
  usableSavedDesign,
  type Preview,
  type Product,
  type Quote,
  type SavedDesign,
} from './design'
import './design.css'
import { OrderCheckout } from '../orders/OrderCheckout'

type Props = {
  initialSkuId?: string
  savedDesignId?: string
  onSaved?: (design: SavedDesign) => void
  onTryOn?: (preview: Preview) => void
}

const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })
const expiry = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' })
const notices: Record<string, string> = {
  BAD_RESPONSE: '报价回复与当前方案不匹配，请重试。',
  FORBIDDEN: '请求没有通过服务端来源校验，请重新打开页面。',
  INVALID_INPUT: '当前组合已不可用，请重新读取商品后再选。',
  LOGIN_REQUIRED: '体验会话已失效，请重新读取商品。',
  NOT_FOUND: '这份方案不存在，或不属于当前体验会话。',
  REQUOTE: '商品版本已变更，请刷新目录、确认当前选择，再重新报价。',
  REVIEW_REQUIRED: '该商品不可展示，请重新读取商品。',
  SOLD_OUT: '当前尺码或颜色已售罄，请重新读取商品。',
}
const refreshCodes = new Set([
  'LOGIN_REQUIRED',
  'INVALID_INPUT',
  'REQUOTE',
  'REVIEW_REQUIRED',
  'SOLD_OUT',
])

function describe(error: unknown) {
  return error instanceof DesignApiError
    ? (notices[error.code] ?? '服务暂不可用，请重试。')
    : '服务暂不可用，请重试。'
}

function mediaPath(url?: string) {
  // 只请求本站根相对的目录素材；测试数据实际没有实拍时走无图占位。
  return url && /^\/(?![/\\])[A-Za-z0-9_./%-]+$/.test(url) ? url : undefined
}

function DesignImage({ preview }: { preview: Preview }) {
  const [failed, setFailed] = useState(false)
  const url = mediaPath(preview.sku.photo_url)
  if (!url || failed) {
    return <div className="yd-image-empty">当前没有可展示的商品图</div>
  }
  return (
    <img
      onError={() => setFailed(true)}
      src={url}
      alt={`${preview.product.name} · ${preview.sku.color_name}`}
      className="yd-image"
    />
  )
}

// 切换入口时不沿用上一次进入页面的异步请求或目录刷新状态。
export function DesignPanel(props: Props) {
  // 保存方案后父组件会更新 savedDesignId；重建这里会中断紧随其后的报价请求。
  return <DesignExperience {...props} />
}

function DesignExperience({ initialSkuId, savedDesignId, onSaved, onTryOn }: Props) {
  const [products, setProducts] = useState<Product[]>([])
  const [preview, setPreview] = useState<Preview | null>(null)
  const [saved, setSaved] = useState<SavedDesign | null>(null)
  const [quote, setQuote] = useState<Quote | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const [expired, setExpired] = useState(false)
  const [error, setError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const loadSlot = useRef(createRequestSlot()).current
  const writeSlot = useRef(createRequestSlot()).current
  const savedDesignIdRef = useRef(savedDesignId)
  const lastChoice = useRef<{ sku?: string; craft?: string | null }>({})
  savedDesignIdRef.current = savedDesignId

  function select(next: Preview | null) {
    writeSlot.cancel()
    lastChoice.current = { sku: next?.sku.sku_id, craft: next?.craft?.craft_id ?? null }
    setPreview(next)
    setQuote(null)
    setSaved(null)
    setSaving(false)
    setExpired(false)
    if (!needsRefresh) setError('')
  }

  function refresh() {
    writeSlot.cancel()
    setLoading(true)
    setRefreshKey((key) => key + 1)
  }

  useEffect(() => {
    const request = loadSlot.start()
    writeSlot.cancel()
    setLoading(true)
    setSaving(false)
    setSaved(null)
    setQuote(null)
    setExpired(false)
    setNeedsRefresh(false)
    setError('')
    void (async () => {
      try {
        const catalog = await loadDesignCatalog(request.signal)
        if (!request.active()) return
        setProducts(catalog)
        const fallback = choose(
          catalog,
          refreshKey > 0 ? (lastChoice.current.sku ?? initialSkuId) : initialSkuId,
          refreshKey > 0 ? lastChoice.current.craft : null,
        )
        setPreview(fallback)
        const designIdToLoad = savedDesignIdRef.current
        if (!designIdToLoad || refreshKey > 0) return
        const existing = await reopenDesign(designIdToLoad, request.signal)
        if (!request.active()) return
        const selected = choose(catalog, existing.sku_id, existing.craft_id)
        if (!selected || !usableSavedDesign(existing, selected)) {
          setPreview(selected)
          setError('原方案中的目录信息已经变更，请确认当前选择后重新报价。')
          return
        }
        setPreview(selected)
        setSaved(existing)
        lastChoice.current = { sku: selected.sku.sku_id, craft: selected.craft?.craft_id }
      } catch (reason) {
        if (request.active()) setError(describe(reason))
      } finally {
        if (request.active()) setLoading(false)
      }
    })()
    return () => {
      loadSlot.cancel()
      writeSlot.cancel()
    }
  }, [initialSkuId, refreshKey, loadSlot, writeSlot])

  useEffect(() => {
    if (!quote || expired) return
    const expiresAt = Date.parse(quote.expires_at)
    const id = window.setTimeout(
      () => setExpired(true),
      Math.max(0, Math.min(2_147_483_647, expiresAt - Date.now())),
    )
    return () => window.clearTimeout(id)
  }, [quote, expired])

  async function submit() {
    if (!preview || saving || needsRefresh || loading) return
    const request = writeSlot.start()
    setError('')
    setExpired(false)
    setQuote(null)
    setSaving(true)
    try {
      const result = await saveAndQuote(
        selectionFor(preview),
        saved && usableSavedDesign(saved, preview) ? saved : null,
        request,
        (design) => {
          if (!usableSavedDesign(design, preview)) throw new DesignApiError('REQUOTE')
          setSaved(design)
          if (design.design_id !== saved?.design_id) onSaved?.(design)
        },
      )
      if (request.active() && result) setQuote(result)
    } catch (reason) {
      if (!request.active()) return
      setError(describe(reason))
      if (reason instanceof DesignApiError && refreshCodes.has(reason.code)) {
        setSaved(null)
        lastChoice.current = { sku: preview.sku.sku_id, craft: preview.craft?.craft_id }
        setNeedsRefresh(true)
      }
    } finally {
      if (request.active()) setSaving(false)
    }
  }

  const productsForSale = products.filter((item) => sellableSkus(item).length > 0)
  const currentColors = preview ? sellableSkus(preview.product) : []
  const crafts = preview ? allowedCrafts(preview.product, preview.sku) : []
  const swatch = /^#[0-9a-fA-F]{6}$/.test(preview?.sku.swatch_hex ?? '')
    ? preview?.sku.swatch_hex
    : undefined
  const fixture =
    !preview ||
    preview.product.product_id.startsWith('test-') ||
    import.meta.env.VITE_USE_MOCK === 'true'

  return (
    <section aria-labelledby="yunglow-design-title" className="yd">
      <header className="section-heading">
        <div>
          <p className="eyebrow">MAKE IT YOURS</p>
          <h2 id="yunglow-design-title">直接选款与定制</h2>
        </div>
      </header>
      {fixture && (
        <p className="mode-banner">
          <span>隔离测试数据</span> 当前示例不代表企业授权商品、实际试穿或真实交易。
        </p>
      )}
      {loading && <p role="status">正在读取可选商品…</p>}
      {!loading && !preview && !error && <p>当前没有可选商品。</p>}
      {!loading && preview && (
        <div className="yd-layout">
          <figure className="yd-preview">
            <DesignImage
              key={`${preview.sku.sku_id}:${preview.sku.photo_url}`}
              preview={preview}
            />
            <figcaption>
              {swatch && (
                <span
                  className="yd-swatch"
                  style={{ backgroundColor: swatch }}
                  aria-hidden="true"
                />
              )}
              {preview.product.name} · {preview.sku.color_name}
              {preview.sku.size ? ` / ${preview.sku.size}` : ''}
              <br />
              {preview.craft
                ? `${preview.craft.name}${preview.craft.position ? ` · ${preview.craft.position}` : ''}`
                : '不加工艺'}
            </figcaption>
            <small>仅显示当前选择，不代表实时衣片效果。</small>
          </figure>
          <div className="yd-controls">
            <label>
              商品
              <select
                value={preview.product.product_id}
                onChange={(event) => {
                  const product = productsForSale.find(
                    (item) => item.product_id === event.target.value,
                  )
                  if (product) select(choose([product]))
                }}
              >
                {productsForSale.map((item) => (
                  <option key={item.product_id} value={item.product_id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              颜色与尺码
              <select
                value={preview.sku.sku_id}
                onChange={(event) =>
                  select(choose([preview.product], event.target.value, preview.craft?.craft_id))
                }
              >
                {currentColors.map((item) => (
                  <option key={item.sku_id} value={item.sku_id}>
                    {item.color_name}
                    {item.size ? ` / ${item.size}` : ''}
                  </option>
                ))}
              </select>
            </label>
            <label>
              工艺
              <select
                value={preview.craft?.craft_id ?? ''}
                onChange={(event) =>
                  select(
                    choose([preview.product], preview.sku.sku_id, event.target.value || null),
                  )
                }
              >
                <option value="">不加工艺</option>
                {crafts.map((item) => (
                  <option key={item.craft_id} value={item.craft_id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="yd-actions">
              <button
                type="button"
                className="button button-dark"
                disabled={saving || needsRefresh}
                onClick={() => void submit()}
              >
                {saving ? '正在保存和报价…' : saved ? '更新服务端报价' : '保存方案并报价'}
              </button>
              {onTryOn && (
                <button type="button" className="button" onClick={() => onTryOn(preview)}>
                  进入试穿
                </button>
              )}
            </div>
            {saved && (
              <p className="yd-reference">
                已保存方案 <code>{saved.design_id}</code>
              </p>
            )}
            <div aria-live="polite">
              {quote && !expired && (
                <>
                  <p className="yd-quote">
                    服务端报价 <strong>{currency.format(quote.total_fen / 100)}</strong>
                    <small>有效至 {expiry.format(new Date(quote.expires_at))}</small>
                  </p>
                  <OrderCheckout
                    quote={quote}
                    preview={preview}
                    onRefreshRequired={(code) => {
                      setQuote(null)
                      setSaved(null)
                      setNeedsRefresh(true)
                      setError(notices[code])
                    }}
                  />
                </>
              )}
              {expired && <p>当前报价已过期，请更新服务端报价。</p>}
            </div>
          </div>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {!loading && (needsRefresh || !preview) && (
        <button type="button" className="button" onClick={refresh}>
          重新读取商品
        </button>
      )}
    </section>
  )
}
