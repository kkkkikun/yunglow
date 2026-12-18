export type OrderSnapshot = {
  product_id: string
  sku_id: string
  design_id: string
  name: string
  fabric: string | null
  size: string | null
  color_name: string
  swatch_hex: string | null
  photo_url: string | null
  craft_id: string | null
  craft_name: string | null
  position: string | null
  embroidery_text?: string | null
  embroidery_position?: string | null
  embroidery_color?: string | null
  product_version: number
  base_fen: number
  extra_fen: number
  total_fen: number
  currency: 'CNY'
}

export type DemoOrder = {
  order_no: string
  quote_id: string
  created_at: string
  is_demo: true
  status: 'demo_created'
  snapshot: OrderSnapshot
}

export type OrderPage = { items: DemoOrder[]; next_cursor: string | null }

export class OrderApiError extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

async function request<Result>(path: string, init?: RequestInit): Promise<Result> {
  const response = await fetch(`/api/v1${path}`, {
    credentials: 'same-origin',
    ...init,
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new OrderApiError(typeof error?.code === 'string' ? error.code : 'REQUEST_FAILED')
  }
  return (await response.json()) as Result
}

function newKey() {
  return globalThis.crypto.randomUUID()
}

const keyPrefix = 'yunglow:order-idempotency:'
const fallbackKeys = new Map<string, string>()

// sessionStorage keeps a retry key if the server committed an order but its response was lost.
export function idempotencyKeyFor(quoteId: string): string {
  const storageKey = `${keyPrefix}${quoteId}`
  const cached = fallbackKeys.get(quoteId)
  if (cached) return cached
  try {
    const existing = sessionStorage.getItem(storageKey)
    if (existing) {
      fallbackKeys.set(quoteId, existing)
      return existing
    }
    const key = newKey()
    sessionStorage.setItem(storageKey, key)
    fallbackKeys.set(quoteId, key)
    return key
  } catch {
    const key = newKey()
    fallbackKeys.set(quoteId, key)
    return key
  }
}

export function createOrder(quoteId: string, idempotencyKey: string): Promise<DemoOrder> {
  return request<DemoOrder>('/orders', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify({ quote_id: quoteId }),
  })
}

export function listOrders(cursor?: string): Promise<OrderPage> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
  return request<OrderPage>(`/orders${query}`)
}

export function getOrder(orderNo: string): Promise<DemoOrder> {
  return request<DemoOrder>(`/orders/${encodeURIComponent(orderNo)}`)
}
