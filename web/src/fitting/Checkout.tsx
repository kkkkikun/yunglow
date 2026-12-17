import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ClipboardList } from 'lucide-react'
import { saveAndQuote } from '../design/api'
import { createRequestSlot, selectionFor, type Product, type Quote } from '../design/design'
import { submitDemoOrder, type DemoOrder } from './integrations'
import { colorName, details, styleName, matchSku, styles, type Look } from './looks'
import Dialog from './Dialog'
import { Knit } from '../Pieces'

export default function Checkout({
  look,
  size,
  products,
  close,
  mock,
  apiError,
  retry,
}: {
  look: Look
  size?: string
  products: Product[]
  close: () => void
  mock: boolean
  apiError: string
  retry: () => void
}) {
  const preview = size && size !== 'M' ? null : matchSku(look, products)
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
  const key = useRef('')
  const enabled = import.meta.env.VITE_DEMO_ORDERS === 'true'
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
        key.current =
          crypto.randomUUID?.() ??
          Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) =>
            v.toString(16).padStart(2, '0'),
          ).join('')
        setQuote(response)
      } else if (enabled) {
        const result = await submitDemoOrder(quote, key.current, task.signal)
        if (task.active()) setOrder(result)
      }
    } catch (reason) {
      if (task.active()) {
        if (reason instanceof Error && reason.message.includes('重新核价')) setQuote(null)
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
  const copy = [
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
          <Knit look={look} />
        </div>
        <div>
          <h3>{styleName(look)}</h3>
          <p>
            {look.cut} ·{' '}
            {[2781, 2769, 2796].includes(look.photoId ?? 0) ? '翻领' : styles[look.shape].short}{' '}
            · {colorName(look.color)}
          </p>
          <p>{details(look)}</p>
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
          <p>
            对应测试商品 {preview.product.name} · {preview.sku.color_name} · {preview.sku.size}{' '}
            码
          </p>
          <p>版型仅供预览。演示订单不扣款、不发货。</p>
          {mock && <p>当前为本地演示，报价与下单接口未启用。可先下载清单。</p>}
          {!mock && !enabled && <p>当前仅支持服务端测试报价，订单接口未启用。</p>}
        </div>
      ) : (
        <div className="notice">
          此组合仅供试穿，尚无可下单的商品。可下载定制清单。试下单请选择经典驼或湖蓝的平纹圆领，保留原名称，可加叶纹刺绣。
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
              className={mock || !preview || (quote && !enabled) ? 'primary' : 'outline'}
              href={plan}
              download="ERDOS-定制清单.txt"
            >
              <ClipboardList /> 下载清单
            </a>
            {!mock && preview && (!quote || enabled) && (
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
