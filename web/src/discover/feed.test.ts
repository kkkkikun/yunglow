import { afterEach, describe, expect, it, vi } from 'vitest'
import feedExample from '../../../contracts/examples/feed.json'
import products from '../../../contracts/examples/products.json'
import { loadExperience, productSkus } from '../api'
import type { Scene } from '../types'
import { newReaction, readFeed, sceneHotspots, sendReaction, testScene } from './feed'

const signal = new AbortController().signal
const first = feedExample['GET /feed'].items[0] as Scene
const second = { ...first, scene_id: 's2', reason: '服务端说明' }
const skus = productSkus(products.items)
const next = { items: [second], next_cursor: null }

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('服务端 Feed', () => {
  it('建立会话、读完分页商品再接入首页，不丢失推荐游标', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'false')
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({ items: [], next_cursor: 'a/b' }))
      .mockResolvedValueOnce(Response.json(products))
      .mockResolvedValueOnce(Response.json({ ...next, next_cursor: 'more' }))
    vi.stubGlobal('fetch', fetch)
    expect(await loadExperience(signal)).toEqual({
      products: products.items,
      scenes: [second],
      nextCursor: 'more',
    })
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/sessions',
      '/api/v1/products',
      '/api/v1/products?cursor=a%2Fb',
      '/api/v1/feed',
    ])
  })
  it('原样采用服务端顺序和 reason；续页只用服务端给出的游标', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ items: [second, first], next_cursor: 'a/b' }))
      .mockResolvedValueOnce(Response.json({ items: [], next_cursor: null }))
    vi.stubGlobal('fetch', fetch)
    const page = await readFeed(signal)
    expect((await readFeed(signal, page)).items).toEqual([second, first])
    expect(fetch.mock.calls[1][0]).toBe('/api/v1/feed?cursor=a%2Fb')
  })
  it('游标失效则从新首页替换，不拼接上一版场景', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ code: 'BAD_CURSOR' }, { status: 400 }))
      .mockResolvedValueOnce(Response.json(next))
    vi.stubGlobal('fetch', fetch)
    expect(await readFeed(signal, { items: [first], next_cursor: 'old' })).toEqual(next)
    expect(fetch.mock.calls[1][0]).toBe('/api/v1/feed')
  })
  it('响应丢失后以相同身份重试，识别 200 幂等回执，新互动另取 ID', async () => {
    const event = newReaction(first, 'like')
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(Response.json({ event_id: event.event_id, revision: 1 }))
    vi.stubGlobal('fetch', fetch)
    await expect(sendReaction(event, signal)).rejects.toThrow()
    await sendReaction(event, signal)
    expect(fetch.mock.calls[1]).toEqual(fetch.mock.calls[0])
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
      type: 'like',
      scene_id: first.scene_id,
      event_id: event.event_id,
    })
    expect(newReaction(first, 'skip').event_id).not.toBe(event.event_id)
  })
  it('接受首次 201，拒绝冲突、错误回执和未确认的响应', async () => {
    const event = newReaction(first, 'skip')
    const receipt = { event_id: event.event_id, revision: 2 }
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json(receipt, { status: 201 }))
        .mockResolvedValueOnce(Response.json(receipt, { status: 409 }))
        .mockResolvedValueOnce(Response.json({ ...receipt, event_id: 'different' }))
        .mockResolvedValueOnce(Response.json({ ...receipt, revision: 0 })),
    )
    await sendReaction(event, signal)
    for (let i = 0; i < 3; i++) await expect(sendReaction(event, signal)).rejects.toThrow()
  })
})

describe('热点与实拍交接', () => {
  it('从商品目录取款式与价格，不依赖灵感图和热点内嵌的价格', () => {
    const [point] = first.hotspots
    const scene = { ...first, hotspots: [{ ...point, sku: { ...skus[1], base_fen: 1 } }] }
    expect(sceneHotspots(scene, skus)).toEqual([{ x: point.x, y: point.y, sku: skus[0] }])
  })
  it('失效绑定、重复热点或坐标异常时不展示该场景', () => {
    const point = first.hotspots[0]
    for (const invalid of [
      { ...point, x: -0.1 },
      { ...point, y: 1.1 },
      { ...point, y: NaN },
      { ...point, sku_id: 'lost' },
      { ...point, x: 0 },
      { ...point, sku_id: skus[1].sku_id },
    ]) {
      expect(sceneHotspots({ ...first, hotspots: [point, invalid] }, skus)).toEqual([])
    }
  })
  it('保留有效的边界坐标和第二热点', () => {
    const point = first.hotspots[0]
    const scene = {
      ...first,
      hotspots: [
        { ...point, x: 0, y: 0 },
        { sku_id: skus[1].sku_id, x: 1, y: 1 },
      ],
    }
    expect(sceneHotspots(scene, skus)).toEqual([
      { x: 0, y: 0, sku: skus[0] },
      { x: 1, y: 1, sku: skus[1] },
    ])
  })
  it('只兼容旧隔离样例；非灵感图、未发布和缺审核信息的非样例不上线', () => {
    const regular = {
      ...first,
      image_url: '/images/scene.png',
      status: undefined,
      is_test_data: false,
    }
    expect(testScene(first)).toBe(true)
    expect(testScene(regular)).toBe(false)
    expect(sceneHotspots({ ...first, status: 'draft' }, skus)).toEqual([])
    expect(
      sceneHotspots({ ...first, image_kind: 'real_photo' } as unknown as Scene, skus),
    ).toEqual([])
    expect(sceneHotspots(regular, skus)).toEqual([])
    expect(sceneHotspots({ ...regular, status: 'published' }, skus)).toHaveLength(1)
  })
})
