import type { Scene, Sku } from '../types'

export type Feed = { items: Scene[]; next_cursor: string | null }
export type Reaction = { event_id: string; type: 'like' | 'skip'; scene_id: string }

export function newReaction(scene: Scene, type: Reaction['type']): Reaction {
  // 局域网 HTTP 预览不一定提供 randomUUID。
  const event_id =
    crypto.randomUUID?.() ??
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('')
  return { event_id, scene_id: scene.scene_id, type }
}

export async function readFeed(signal: AbortSignal, previous?: Feed): Promise<Feed> {
  const cursor = previous?.next_cursor
  const url = '/api/v1/feed' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '')
  const response = await fetch(url, { signal, cache: 'no-store' })
  if (!response.ok) {
    // 排序修订可能已在另一标签页变化；重新取首页，不能拼接不同版本。
    if (cursor && response.status === 400 && (await response.json()).code === 'BAD_CURSOR') {
      return readFeed(signal)
    }
    throw new Error('暂时无法读取灵感')
  }
  const page: Feed = await response.json()
  if (!Array.isArray(page.items)) throw new Error('灵感回复格式不正确')
  return previous && cursor ? { ...page, items: [...previous.items, ...page.items] } : page
}

export async function sendReaction(event: Reaction, signal: AbortSignal) {
  const response = await fetch('/api/v1/events', {
    signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(event),
  })
  if (response.status !== 200 && response.status !== 201) throw new Error('无法确认互动')
  const receipt = await response.json()
  if (
    receipt.event_id !== event.event_id ||
    !Number.isSafeInteger(receipt.revision) ||
    receipt.revision < 1
  ) {
    throw new Error('互动回执不匹配')
  }
}

export function testScene(scene: Scene & { is_test_data?: boolean }) {
  return scene.is_test_data ?? scene.image_url.startsWith('/test-assets/')
}

export function sceneHotspots(scene: Scene & { status?: string }, skus: Sku[]) {
  const isolatedLegacy =
    scene.status === undefined &&
    testScene(scene) &&
    scene.image_url.startsWith('/test-assets/')
  if (
    scene.image_kind !== 'ai_inspiration' ||
    (!isolatedLegacy && scene.status !== 'published')
  )
    return []
  const points: { x: number; y: number; sku: Sku }[] = []
  for (const { x, y, sku_id } of scene.hotspots) {
    const sku = skus.find((item) => item.sku_id === sku_id)
    if (
      !sku ||
      !sku_id ||
      points.some((p) => p.sku.sku_id === sku_id || (p.x === x && p.y === y)) ||
      sku.image_kind !== 'real_photo' ||
      !sku.photo_url ||
      !Number.isFinite(x) ||
      x < 0 ||
      x > 1 ||
      !Number.isFinite(y) ||
      y < 0 ||
      y > 1
    )
      return []
    // 价格与款式以商品目录为准，不采用灵感图或热点上的冗余属性。
    points.push({ x, y, sku })
  }
  return points
}
