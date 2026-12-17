import type { Quote } from '../design/design'
import type { Look, Shape } from './looks'

// 预留扩展点。未配置时不构造虚拟接口地址，也不传输人像或样衣。
// 相似款返回候选信息，订单仍须单独通过商品目录与工艺白名单校验。
export type FittingServices = {
  identifySample?: (
    sample: Blob,
    signal: AbortSignal,
  ) => Promise<{ shape: Shape; colors: string[]; similarSkuIds: string[] }>
  syncWardrobe?: (looks: Look[], signal: AbortSignal) => Promise<void>
  renderPhoto?: (
    input: { consentedPhoto: Blob; look: Look },
    signal: AbortSignal,
  ) => Promise<Blob>
}
export const services: FittingServices = {}

export type DemoOrder = {
  quote_id: string
  order_no: string
  is_demo: true
  status: 'demo_created'
}

export async function submitDemoOrder(
  quote: Quote,
  key: string,
  signal: AbortSignal,
): Promise<DemoOrder> {
  if (import.meta.env.VITE_USE_MOCK === 'true' || import.meta.env.VITE_DEMO_ORDERS !== 'true') {
    throw new Error('演示订单接口尚未启用')
  }
  const response = await fetch('/api/v1/orders', {
    signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify({ quote_id: quote.quote_id }),
  })
  if (response.status === 409) throw new Error('商品或报价已变化，请重新核价')
  if (!response.ok) throw new Error('提交未确认，请重试本次演示订单')
  const order: DemoOrder = await response.json()
  if (
    order.is_demo !== true ||
    order.status !== 'demo_created' ||
    order.quote_id !== quote.quote_id ||
    !order.order_no
  )
    throw new Error('订单返回内容异常，请重试本次演示订单')
  return order
}
