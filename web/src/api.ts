import productExample from '../../contracts/examples/products.json'
import feedExample from '../../contracts/examples/feed.json'
import type { Scene, Sku } from './types'

type Product = (typeof productExample.items)[number]

export async function loadExperience(
  signal?: AbortSignal,
): Promise<{ products: Product[]; scenes: Scene[] }> {
  if (import.meta.env.VITE_USE_MOCK === 'true') {
    return { products: productExample.items, scenes: feedExample['GET /feed'].items as Scene[] }
  }

  const session = await fetch('/api/v1/sessions', {
    signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  if (!session.ok) throw new Error('无法建立体验会话，请检查 API 服务。')

  const [productsResponse, feedResponse] = await Promise.all([
    fetch('/api/v1/products', { signal }),
    fetch('/api/v1/feed', { signal }),
  ])
  if (!productsResponse.ok || !feedResponse.ok) {
    throw new Error('暂时无法读取商品与灵感，请重试。')
  }
  const products = (await productsResponse.json()) as { items: Product[] }
  const feed = (await feedResponse.json()) as { items: Scene[] }
  return { products: products.items, scenes: feed.items }
}

export function productSkus(products: Product[]): Sku[] {
  return products.flatMap((product) => product.skus) as Sku[]
}

export async function revokeExperience() {
  if (import.meta.env.VITE_USE_MOCK === 'true') return
  const response = await fetch('/api/v1/sessions', { method: 'DELETE' })
  if (!response.ok) throw new Error('旧体验会话撤销失败。')
}
