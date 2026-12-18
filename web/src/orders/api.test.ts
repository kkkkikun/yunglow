import { afterEach, describe, expect, it, vi } from 'vitest'
import { createOrder, getOrder, idempotencyKeyFor, listOrders, OrderApiError } from './api'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function stubFetch() {
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const order = {
  order_no: 'DEMO-abc',
  quote_id: 'q-1',
  created_at: '2026-12-17T02:00:00Z',
  is_demo: true as const,
  status: 'demo_created' as const,
  snapshot: {
    product_id: 'p1',
    sku_id: 's1',
    design_id: 'd1',
    name: '羊绒衫',
    fabric: '羊绒',
    size: 'M',
    color_name: '暖棕',
    swatch_hex: '#71543e',
    photo_url: '/coat.png',
    craft_id: 'c1',
    craft_name: '刺绣',
    position: '左胸',
    product_version: 2,
    base_fen: 10000,
    extra_fen: 500,
    total_fen: 10500,
    currency: 'CNY' as const,
  },
}

describe('用户演示订单 API', () => {
  it('同一报价在请求失败后重试时复用同一个幂等键', async () => {
    const values = new Map<string, string>()
    const getItem = vi.fn((key: string) => values.get(key) ?? null)
    const setItem = vi.fn((key: string, value: string) => values.set(key, value))
    vi.stubGlobal('sessionStorage', { getItem, setItem })
    const fetch = stubFetch()
      .mockRejectedValueOnce(new TypeError('network lost'))
      .mockResolvedValueOnce(Response.json(order, { status: 201 }))

    const key = idempotencyKeyFor('q-1')
    expect(idempotencyKeyFor('q-1')).toBe(key)
    await expect(createOrder('q-1', idempotencyKeyFor('q-1'))).rejects.toThrow('network lost')
    expect(await createOrder('q-1', idempotencyKeyFor('q-1'))).toEqual(order)
    expect(setItem).toHaveBeenCalledWith('yunglow:order-idempotency:q-1', key)
    expect(fetch.mock.calls.map(([, init]) => init?.headers)).toEqual([
      { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    ])
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({ quote_id: 'q-1' })
  })

  it('浏览器存储不可用时，在当前页面内仍复用重试键', () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new Error('storage disabled')
      },
      setItem: () => {
        throw new Error('storage disabled')
      },
    })
    expect(idempotencyKeyFor('q-no-storage')).toBe(idempotencyKeyFor('q-no-storage'))
  })

  it.each(['REQUOTE', 'SOLD_OUT'])('保留服务端 %s 冲突码供页面提示', async (code) => {
    stubFetch().mockResolvedValueOnce(Response.json({ code }, { status: 409 }))
    await expect(createOrder('q-1', 'key')).rejects.toEqual(new OrderApiError(code))
  })

  it('刷新后可从服务端读取历史列表、分页和同一订单详情', async () => {
    const fetch = stubFetch()
      .mockResolvedValueOnce(Response.json({ items: [order], next_cursor: 'DEMO-abc' }))
      .mockResolvedValueOnce(Response.json({ items: [], next_cursor: null }))
      .mockResolvedValueOnce(Response.json(order))

    expect(await listOrders()).toEqual({ items: [order], next_cursor: 'DEMO-abc' })
    expect(await listOrders('DEMO-abc')).toEqual({ items: [], next_cursor: null })
    expect(await getOrder('DEMO-abc')).toEqual(order)
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/orders',
      '/api/v1/orders?cursor=DEMO-abc',
      '/api/v1/orders/DEMO-abc',
    ])
    expect(fetch.mock.calls.every(([, init]) => init?.credentials === 'same-origin')).toBe(true)
  })
})
