import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ClipboardList } from 'lucide-react'
import { saveAndQuote } from '../design/api'
import { createRequestSlot, selectionFor, type Product, type Quote } from '../design/design'
import { createOrder, idempotencyKeyFor, OrderApiError, type DemoOrder } from '../orders/api'
import { checkoutSelection, type Item } from '../collection'
import { colorName, details, styleName, styles, type Look } from './looks'
import Dialog from './Dialog'
import { Knit, ProductImage } from '../Pieces'

export default function Checkout({
  look,
  item,
  scene,
  size,
  products,
  close,
  mock,
  apiError,
  retry,
}: {
  item?: Item
  scene?: string
  look: Look
  size?: string
  products: Product[]
  close: () => void
  mock: boolean
  apiError: string
  retry: () => void
}) {
  const preview = item ? checkoutSelection(products, item, scene) : null
  const [quote, setQuote] = useState<Quote | null>(null)
  const [order, setOrder] = useState<DemoOrder | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!quote || order || busy) return
    const timeout = window.setTimeout(
      () => {
        setQuote(null)
        setMessage('报价已过期，请重新获取。')
      },
      Math.max(0, Date.parse(quote.expires_at) - Date.now()),
    )
    return () => window.clearTimeout(timeout)
  }, [quote, order, busy])
  const [message, setMessage] = useState('')
  const slot = useRef(createRequestSlot())
  const submitting = useRef(false)

  useEffect(() => {
    const operation = slot.current
    return () => operation.cancel()
  }, [])
  async function proceed() {
    if (mock || !preview || submitting.current) return
    submitting.current = true
    const task = slot.current.start()
    setBusy(true)
    setMessage('')
    try {
      if (!quote || Date.parse(quote.expires_at) <= Date.now()) {
        setQuote(null)
        const response = await saveAndQuote(selectionFor(preview), null, task, () => true)
        if (!response || !task.active()) return
        if (response.product_version !== preview.product.version)
          throw new Error('款式已更新，请重新选择')
        setQuote(response)
      } else {
        const result = await createOrder(quote.quote_id, idempotencyKeyFor(quote.quote_id))
        if (
          !result.is_demo ||
          result.quote_id !== quote.quote_id ||
          !result.order_no ||
          result.status !== 'demo_created'
        )
          throw new Error('演示订单回执异常，请重试')
        if (task.active()) setOrder(result)
      }
    } catch (reason) {
      if (task.active()) {
        if (reason instanceof OrderApiError && reason.code === 'REQUOTE') {
          setQuote(null)
          setMessage('报价已失效，请重新核价')
          return
        }
        setMessage(
          reason instanceof Error && /[\u4e00-\u9fa5]/.test(reason.message)
            ? reason.message
            : '服务暂不可用，请核对库存或稍后重试',
        )
      }
    } finally {
      if (task.active()) {
        submitting.current = false
        setBusy(false)
      }
    }
  }
  const copy = item
    ? [item.title, item.colorName, size].filter(Boolean).join(' · ')
    : [
        styleName(look),
        [2781, 2769, 2796].includes(look.photoId ?? 0) ? '翻领' : styles[look.shape].short,
        look.cut,
        size,
        colorName(look.color),
        look.color,
        details(look),
      ].join(' · ')
  const plan =
    'data:text/plain;charset=utf-8,' +
    encodeURIComponent(
      'ERDOS CASHMERE · 定制意向清单\n' +
        copy +
        '\n界面演示，仅供确认需求。实拍图仅供参考。本清单不代表订单或成交。',
    )
  return (
    <Dialog title={order ? '演示订单已创建' : '确认购买方案'} close={close}>
      <div className="product-row">
        <div className="thumb">
          {item ? <ProductImage item={item} /> : <Knit look={look} />}
        </div>
        <div>
          <h3>{item?.title ?? styleName(look)}</h3>
          <p>
            {item
              ? [item.colorName, size].filter(Boolean).join(' · ')
              : [look.cut, styles[look.shape].short, colorName(look.color), details(look)].join(
                  ' · ',
                )}
          </p>
        </div>
      </div>
      {apiError ? (
        <div className="notice" role="alert">
          {apiError}
          <button className="link" onClick={retry}>
            重试
          </button>
        </div>
      ) : preview ? (
        <div className="notice">
          <p>报价仅包含所选商品，不含定制意向。演示订单不扣款、不发货。</p>
          {mock && <p>当前为本地演示，报价与下单接口未启用。可先下载清单。</p>}
        </div>
      ) : (
        <div className="notice">
          此组合暂无对应的可售商品，可下载意向清单。请从商品详情选择可报价款式。
        </div>
      )}
      {quote && (
        <p className="price">
          测试报价 ¥ {(quote.total_fen / 100).toFixed(2)}{' '}
          {!order && (
            <small>有效至 {new Date(quote.expires_at).toLocaleTimeString('zh-CN')}</small>
          )}
        </p>
      )}
      {order && (
        <p className="notice">
          演示单号 <strong>{order.order_no}</strong>
        </p>
      )}
      {message && <p role="alert">{message}</p>}
      <div className="dialog-actions">
        {order ? (
          <button className="primary" onClick={close}>
            完成
          </button>
        ) : (
          <>
            <a
              className={mock || !preview ? 'primary' : 'outline'}
              href={plan}
              download="ERDOS-定制清单.txt"
            >
              <ClipboardList /> 下载清单
            </a>
            {!mock && preview && (
              <button className="primary" disabled={busy} onClick={() => void proceed()}>
                {busy ? '正在处理…' : quote ? '确认演示下单' : '获取测试报价'} <ArrowRight />
              </button>
            )}
          </>
        )}
      </div>
    </Dialog>
  )
}
