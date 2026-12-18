export type MerchantSku = {
  sku_id: string
  product_id: string
  color_name: string
  base_fen: number
  photo_url: string
  image_kind: 'real_photo'
  size?: string
  swatch_hex?: string
  texture_url?: string
  stock?: number
  allowed_craft_ids: string[]
}

export type MerchantCraft = {
  craft_id: string
  name: string
  position: string
  overlay_url: string
  extra_fen: number
  enabled: boolean
}

export type MerchantProduct = {
  product_id: string
  name: string
  fabric: string
  version: number
  authorized: boolean
  status: 'draft' | 'published' | 'rejected'
  is_test_data: boolean
  skus: MerchantSku[]
  crafts: MerchantCraft[]
}

export type MerchantOrder = {
  order_no: string
  quote_id: string
  created_at: string
  is_demo: true
  status: 'demo_created'
  snapshot: {
    product_id: string
    sku_id: string
    design_id: string
    name: string
    fabric: string
    size: string
    color_name: string
    swatch_hex: string
    photo_url: string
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
}

export type MerchantStats = {
  published_count: number
  demo_order_count: number
  demo_order_total_fen?: number
}

export type ProductChanges = {
  name?: string
  fabric?: string
  skus?: Array<{
    sku_id: string
    color_name: string
    swatch_hex: string
    base_fen: number
  }>
  crafts?: Array<{ craft_id: string; extra_fen: number; enabled: boolean }>
}

export class MerchantApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code)
  }
}

async function request<Result>(path: string, init: RequestInit = {}): Promise<Result> {
  const response = await fetch(`/api/v1/merchant${path}`, {
    credentials: 'same-origin',
    ...init,
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { code?: unknown }
    throw new MerchantApiError(
      typeof body.code === 'string' ? body.code : 'REQUEST_FAILED',
      response.status,
    )
  }
  if (response.status === 204) return undefined as Result
  return (await response.json()) as Result
}

export function merchantLogin(account: string, password: string) {
  return request<{ merchant_id: string }>('/sessions', {
    method: 'POST',
    body: JSON.stringify({ account, password }),
  })
}

export function merchantLogout() {
  return request<void>('/sessions', { method: 'DELETE' })
}

export function loadMerchantProducts() {
  return request<{ items: MerchantProduct[]; next_cursor: string | null }>('/products')
}

export function updateMerchantProduct(
  productId: string,
  version: number,
  changes: ProductChanges,
) {
  return request<MerchantProduct>(`/products/${encodeURIComponent(productId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ version, changes }),
  })
}

export function loadMerchantStats() {
  return request<MerchantStats>('/stats')
}

export function findMerchantOrder(orderNo: string) {
  return request<MerchantOrder>(`/orders/${encodeURIComponent(orderNo)}`)
}
