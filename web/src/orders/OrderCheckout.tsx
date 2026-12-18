import { useState } from 'react'
import type { Preview, Quote } from '../design/design'
import { createOrder, idempotencyKeyFor, OrderApiError, type DemoOrder } from './api'
import './orders.css'

const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })

const messages: Record<string, string> = {
  REQUOTE: '报价已变化或过期，请刷新商品并重新报价后再确认。',
  SOLD_OUT: '当前商品已售罄，请刷新商品后选择其他可售款式。',
  IDEMPOTENCY_CONFLICT: '本次提交状态冲突，请重新报价后再试。',
  LOGIN_REQUIRED: '体验会话已失效，请刷新页面后重试。',
}

type Props = {
  quote: Quote
  preview: Preview
  onCreated?: (order: DemoOrder) => void
  onRefreshRequired?: (code: string) => void
}

export function OrderCheckout({ quote, preview, onCreated, onRefreshRequired }: Props) {
  const [submitting, setSubmitting] = useState(false)
  const [order, setOrder] = useState<DemoOrder | null>(null)
  const [error, setError] = useState('')

  async function confirm() {
    if (submitting) return
    setSubmitting(true)
    setError('')
    try {
      const created = await createOrder(quote.quote_id, idempotencyKeyFor(quote.quote_id))
      setOrder(created)
      onCreated?.(created)
    } catch (reason) {
      if (
        reason instanceof OrderApiError &&
        (reason.code === 'REQUOTE' || reason.code === 'SOLD_OUT')
      ) {
        onRefreshRequired?.(reason.code)
      }
      setError(
        reason instanceof OrderApiError
          ? (messages[reason.code] ??
              '订单提交未确认。请使用同一报价重试，系统会按幂等键返回原单。')
          : '订单提交未确认。请使用同一报价重试，系统会按幂等键返回原单。',
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="yo-checkout" aria-label="演示订单">
      <button
        type="button"
        className="button button-dark"
        disabled={submitting || Boolean(order)}
        onClick={() => void confirm()}
      >
        {submitting ? '正在提交…' : order ? '演示订单已创建' : '确认提交演示订单'}
      </button>
      {error && <p role="alert">{error}</p>}
      {order && (
        <article className="yo-order-card" aria-live="polite">
          <p className="yo-demo-label">演示订单，不触发真实支付</p>
          <h3>{order.order_no}</h3>
          <p>
            {order.snapshot.name} · {order.snapshot.color_name}
            {order.snapshot.size ? ` / ${order.snapshot.size}` : ''}
          </p>
          <p>
            {order.snapshot.craft_name ?? '不加工艺'}
            {order.snapshot.position ? ` · ${order.snapshot.position}` : ''}
          </p>
          <p>
            确认价格 <strong>{currency.format(order.snapshot.total_fen / 100)}</strong>
          </p>
          <small>订单保存商品、颜色、工艺和价格快照。目录调整不会改变此订单。</small>
        </article>
      )}
      <small>
        当前确认金额 {currency.format(quote.total_fen / 100)} · {preview.product.name}
      </small>
    </section>
  )
}
