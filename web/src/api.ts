import productExample from '../../contracts/examples/products.json'
import feedExample from '../../contracts/examples/feed.json'
import type { Scene, Sku } from './types'
import { loadDesignCatalog } from './design/api'
import { readFeed } from './discover/feed'

type Product = (typeof productExample.items)[number]

export async function loadExperience(
  signal: AbortSignal = new AbortController().signal,
): Promise<{ products: Product[]; scenes: Scene[]; nextCursor: string | null }> {
  if (import.meta.env.VITE_USE_MOCK === 'true') {
    return {
      products: productExample.items,
      scenes: feedExample['GET /feed'].items as Scene[],
      nextCursor: null,
    }
  }

  // 复用直接选款的会话与分页读取，避免后续页的 SKU 在发现页丢失。
  const products = await loadDesignCatalog(signal).catch(() => {
    throw new Error('暂时无法读取商品，请检查会话后重试。')
  })
  const feed = await readFeed(signal)
  return { products: products as Product[], scenes: feed.items, nextCursor: feed.next_cursor }
}

export function productSkus(products: Product[]): Sku[] {
  return products.flatMap((product) => product.skus) as Sku[]
}

export async function revokeExperience() {
  if (import.meta.env.VITE_USE_MOCK === 'true') return
  const response = await fetch('/api/v1/sessions', { method: 'DELETE' })
  if (!response.ok) throw new Error('旧体验会话撤销失败。')
}
