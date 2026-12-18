import { useCallback, useEffect, useState } from 'react'
import { getOrder, listOrders, OrderApiError, type DemoOrder } from './api'
import './orders.css'

const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })
const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })

function OrderSummary({ order }: { order: DemoOrder }) {
  return (
    <>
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
      {order.snapshot.embroidery_text ? (
        <p>
          文字刺绣「{order.snapshot.embroidery_text}」
          {order.snapshot.embroidery_position
            ? ` · ${order.snapshot.embroidery_position === 'left_chest' ? '左胸' : '袖口'}`
            : ''}
        </p>
      ) : null}
      <p>
        确认价格 <strong>{currency.format(order.snapshot.total_fen / 100)}</strong>
      </p>
      <small>创建于 {date.format(new Date(order.created_at))}</small>
    </>
  )
}

export function OrdersPanel() {
  const [orders, setOrders] = useState<DemoOrder[]>([])
  const [selected, setSelected] = useState<DemoOrder | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async (nextCursor?: string) => {
    setLoading(true)
    setError('')
    try {
      const page = await listOrders(nextCursor)
      setOrders((current) => (nextCursor ? [...current, ...page.items] : page.items))
      setCursor(page.next_cursor)
    } catch (reason) {
      setError(
        reason instanceof OrderApiError && reason.code === 'LOGIN_REQUIRED'
          ? '体验会话已失效，请刷新页面后重试。'
          : '暂时无法读取演示订单，请重试。',
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function openOrder(orderNo: string) {
    setError('')
    try {
      setSelected(await getOrder(orderNo))
    } catch {
      setError('订单详情暂时无法读取，请重试。')
    }
  }

  return (
    <section className="yo-orders" aria-labelledby="yo-orders-title">
      <header>
        <p className="eyebrow">MY ORDERS</p>
        <h2 id="yo-orders-title">我的演示订单</h2>
        <p>演示订单，不触发真实支付。</p>
      </header>
      {loading && <p role="status">正在读取订单…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && orders.length === 0 && <p>还没有演示订单。</p>}
      <ul className="yo-order-list">
        {orders.map((order) => (
          <li key={order.order_no}>
            <button
              type="button"
              className="yo-order-link"
              onClick={() => void openOrder(order.order_no)}
            >
              <strong>{order.order_no}</strong>
              <span>
                {order.snapshot.name} · {order.snapshot.color_name}
              </span>
              <span>{currency.format(order.snapshot.total_fen / 100)}</span>
            </button>
          </li>
        ))}
      </ul>
      {cursor && (
        <button
          type="button"
          className="button"
          disabled={loading}
          onClick={() => void load(cursor)}
        >
          读取更多
        </button>
      )}
      {selected && (
        <article className="yo-order-card" aria-label="订单详情">
          <OrderSummary order={selected} />
        </article>
      )}
      {orders.length > 0 && (
        <form
          className="yo-order-lookup"
          onSubmit={(event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            const orderNo = String(form.get('order_no') ?? '').trim()
            if (orderNo) void openOrder(orderNo)
          }}
        >
          <label>
            按演示单号查询
            <input name="order_no" placeholder="DEMO-…" />
          </label>
          <button className="button" type="submit">
            查询
          </button>
        </form>
      )}
    </section>
  )
}
