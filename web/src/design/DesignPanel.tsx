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
import { DesignArtwork } from './DesignArtwork'

type Props = {
  draft?: Preview
  initialSkuId?: string
  initialSceneId?: string
  savedDesignId?: string
  onSaved?: (design: SavedDesign) => void
  onTryOn?: (preview: Preview) => void
  favoritedProductIds?: ReadonlySet<string>
  onToggleProductFavorite?: (productId: string) => void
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

// 切换入口时不沿用上一次进入页面的异步请求或目录刷新状态。
export function DesignPanel(props: Props) {
  // 保存方案后父组件会更新 savedDesignId；重建这里会中断紧随其后的报价请求。
  return <DesignExperience {...props} />
}

function DesignExperience({
  draft,
  initialSkuId,
  initialSceneId,
  savedDesignId,
  onSaved,
  onTryOn,
  favoritedProductIds,
  onToggleProductFavorite,
}: Props) {
  const [products, setProducts] = useState<Product[]>([])
  const [preview, setPreview] = useState<Preview | null>(null)
  const [saved, setSaved] = useState<SavedDesign | null>(null)
  const [quote, setQuote] = useState<Quote | null>(null)
  const [embroideryText, setEmbroideryText] = useState('')
  const [embroideryPosition, setEmbroideryPosition] = useState<'left_chest' | 'sleeve'>(
    'left_chest',
  )
  const [embroideryColor, setEmbroideryColor] = useState<'warm_gold' | 'ivory' | 'dark_brown'>(
    'warm_gold',
  )
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const [expired, setExpired] = useState(false)
  const [error, setError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const loadSlot = useRef(createRequestSlot()).current
  const writeSlot = useRef(createRequestSlot()).current
  const savedDesignIdRef = useRef(savedDesignId)
  const lastChoice = useRef<{ sku?: string; craft?: string | null; scene?: string | null }>({})
  savedDesignIdRef.current = savedDesignId

  function select(next: Preview | null) {
    writeSlot.cancel()
    lastChoice.current = {
      sku: next?.sku.sku_id,
      craft: next?.craft?.craft_id ?? null,
      scene: next?.scene_id ?? null,
    }
    setPreview(next)
    setQuote(null)
    setSaved(null)
    setEmbroideryText('')
    setEmbroideryPosition('left_chest')
    setEmbroideryColor('warm_gold')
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
        const selectedPreview = choose(
          catalog,
          refreshKey > 0 ? (lastChoice.current.sku ?? initialSkuId) : initialSkuId,
          refreshKey > 0 ? lastChoice.current.craft : (draft?.craft?.craft_id ?? null),
        )
        const fallback = selectedPreview
          ? {
              ...selectedPreview,
              scene_id:
                refreshKey > 0 ? (lastChoice.current.scene ?? null) : (initialSceneId ?? null),
            }
          : null
        if (!refreshKey && draft && fallback?.sku.sku_id === draft.sku.sku_id) {
          setEmbroideryText(draft.embroidery_text ?? '')
          setEmbroideryPosition(draft.embroidery_position ?? 'left_chest')
          setEmbroideryColor(draft.embroidery_color ?? 'warm_gold')
        }
        setPreview(fallback)
        const designIdToLoad = savedDesignIdRef.current
        if (!designIdToLoad || refreshKey > 0) return
        const existing = await reopenDesign(designIdToLoad, request.signal)
        if (!request.active()) return
        const reopened = choose(catalog, existing.sku_id, existing.craft_id)
        const selected = reopened
          ? {
              ...reopened,
              scene_id: existing.scene_id ?? null,
              embroidery_text: existing.embroidery_text ?? null,
              embroidery_position: existing.embroidery_position ?? null,
              embroidery_color: existing.embroidery_color ?? null,
            }
          : null
        if (!selected || !usableSavedDesign(existing, selected)) {
          setPreview(selected)
          setError('原方案中的目录信息已经变更，请确认当前选择后重新报价。')
          return
        }
        setPreview(selected)
        setSaved(existing)
        setEmbroideryText(existing.embroidery_text ?? '')
        setEmbroideryPosition(existing.embroidery_position ?? 'left_chest')
        setEmbroideryColor(existing.embroidery_color ?? 'warm_gold')
        lastChoice.current = {
          sku: selected.sku.sku_id,
          craft: selected.craft?.craft_id,
          scene: selected.scene_id,
        }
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
  }, [draft, initialSkuId, initialSceneId, refreshKey, loadSlot, writeSlot])

  useEffect(() => {
    if (!quote || expired) return
    const expiresAt = Date.parse(quote.expires_at)
    const id = window.setTimeout(
      () => setExpired(true),
      Math.max(0, Math.min(2_147_483_647, expiresAt - Date.now())),
    )
    return () => window.clearTimeout(id)
  }, [quote, expired])

  const previewWithEmbroidery = preview
    ? {
        ...preview,
        embroidery_text: embroideryText || null,
        embroidery_position: embroideryText ? embroideryPosition : null,
        embroidery_color: embroideryText ? embroideryColor : null,
      }
    : null

  function updateEmbroidery(next: {
    text?: string
    position?: 'left_chest' | 'sleeve'
    color?: 'warm_gold' | 'ivory' | 'dark_brown'
  }) {
    writeSlot.cancel()
    if (next.text !== undefined) setEmbroideryText(next.text)
    if (next.position !== undefined) setEmbroideryPosition(next.position)
    if (next.color !== undefined) setEmbroideryColor(next.color)
    setQuote(null)
    setSaved(null)
    setExpired(false)
    setSaving(false)
  }

  async function submit() {
    if (!previewWithEmbroidery || saving || needsRefresh || loading) return
    const request = writeSlot.start()
    setError('')
    setExpired(false)
    setQuote(null)
    setSaving(true)
    try {
      const result = await saveAndQuote(
        selectionFor(previewWithEmbroidery),
        saved && usableSavedDesign(saved, previewWithEmbroidery) ? saved : null,
        request,
        (design) => {
          if (!usableSavedDesign(design, previewWithEmbroidery)) {
            throw new DesignApiError('REQUOTE')
          }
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
        lastChoice.current = {
          sku: previewWithEmbroidery.sku.sku_id,
          craft: previewWithEmbroidery.craft?.craft_id,
          scene: previewWithEmbroidery.scene_id,
        }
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
    preview.product.product_id.startsWith('demo-') ||
    import.meta.env.VITE_USE_MOCK === 'true'

  return (
    <section aria-label="直接选款与定制" className="yd">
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
            <DesignArtwork
              key={`${preview.sku.sku_id}:${preview.sku.photo_url}`}
              preview={previewWithEmbroidery!}
              embroideryText={embroideryText}
              embroideryPosition={embroideryPosition}
              embroideryColor={embroideryColor}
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
              {embroideryText && (
                <>
                  <br />
                  刺绣文字：{embroideryText}
                </>
              )}
            </figcaption>
            <small>实时定制效果示意，正式款式与工艺以商家授权资料为准。</small>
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
            {onToggleProductFavorite && (
              <button
                className="link-action"
                type="button"
                onClick={() => onToggleProductFavorite(preview.product.product_id)}
              >
                {favoritedProductIds?.has(preview.product.product_id)
                  ? '已收藏此商品（点击取消）'
                  : '收藏此商品'}
              </button>
            )}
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
            {currentColors.length > 1 && (
              <div className="yd-thumbs" role="group" aria-label="颜色缩略图">
                {currentColors.map((item) => (
                  <button
                    key={item.sku_id}
                    type="button"
                    className={
                      'yd-thumb' + (item.sku_id === preview.sku.sku_id ? ' active' : '')
                    }
                    aria-pressed={item.sku_id === preview.sku.sku_id}
                    aria-label={`${item.color_name}${item.size ? ' / ' + item.size : ''}`}
                    title={`${item.color_name}${item.size ? ' / ' + item.size : ''}`}
                    onClick={() =>
                      select(choose([preview.product], item.sku_id, preview.craft?.craft_id))
                    }
                  >
                    <img src={item.photo_url} alt="" loading="lazy" />
                  </button>
                ))}
              </div>
            )}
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
            <div className="yd-chips" role="group" aria-label="工艺快捷选择">
              <button
                type="button"
                className={'yd-chip' + (!preview.craft ? ' active' : '')}
                aria-pressed={!preview.craft}
                onClick={() => select(choose([preview.product], preview.sku.sku_id, null))}
              >
                不加工艺
              </button>
              {crafts.map((item) => (
                <button
                  key={item.craft_id}
                  type="button"
                  disabled={!item.enabled}
                  className={
                    'yd-chip' + (preview.craft?.craft_id === item.craft_id ? ' active' : '')
                  }
                  aria-pressed={preview.craft?.craft_id === item.craft_id}
                  onClick={() =>
                    select(choose([preview.product], preview.sku.sku_id, item.craft_id))
                  }
                >
                  {item.name}
                  {typeof item.extra_fen === 'number'
                    ? ` · ¥${(item.extra_fen / 100).toFixed(2)}`
                    : ''}
                </button>
              ))}
            </div>
            <label>
              刺绣文字（1–8 个中英文或数字）
              <input
                value={embroideryText}
                maxLength={8}
                pattern="[\\u4e00-\\u9fffA-Za-z0-9]{1,8}"
                disabled={!preview.craft}
                placeholder={preview.craft ? '例如：暖绒' : '请先选择可用刺绣工艺'}
                onChange={(event) => updateEmbroidery({ text: event.target.value })}
                aria-describedby="yd-embroidery-help"
              />
            </label>
            <p id="yd-embroidery-help" className="yd-help">
              文字刺绣固定加价 ¥8.00，清空文字后恢复基础工艺价格。
            </p>
            {embroideryText && (
              <div className="yd-embroidery-options">
                <label>
                  刺绣位置
                  <select
                    value={embroideryPosition}
                    onChange={(event) =>
                      updateEmbroidery({
                        position: event.target.value as 'left_chest' | 'sleeve',
                      })
                    }
                  >
                    <option value="left_chest">左胸</option>
                    <option value="sleeve">袖口</option>
                  </select>
                </label>
                <label>
                  刺绣颜色
                  <select
                    value={embroideryColor}
                    onChange={(event) =>
                      updateEmbroidery({
                        color: event.target.value as 'warm_gold' | 'ivory' | 'dark_brown',
                      })
                    }
                  >
                    <option value="warm_gold">暖金</option>
                    <option value="ivory">米白</option>
                    <option value="dark_brown">深棕</option>
                  </select>
                </label>
              </div>
            )}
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
                <button
                  type="button"
                  className="button"
                  onClick={() => previewWithEmbroidery && onTryOn(previewWithEmbroidery)}
                >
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
                    {fixture ? '演示报价' : '服务端报价'}{' '}
                    <strong>{currency.format(quote.total_fen / 100)}</strong>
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
