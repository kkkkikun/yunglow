import { afterEach, describe, expect, it, vi } from 'vitest'
import productsExample from '../../../contracts/examples/products.json'
import { loadDesignCatalog, quoteDesign, reopenDesign, saveAndQuote } from './api'
import { choose, createRequestSlot, selectionFor, type Quote, type SavedDesign } from './design'

const [product] = productsExample.items
const blue = selectionFor(choose([product], product.skus[0].sku_id)!)
const camel = selectionFor(
  choose([product], product.skus[1].sku_id, product.crafts[0].craft_id)!,
)
const saved = (selection = blue, id = 'd_blue'): SavedDesign => ({
  ...selection,
  design_id: id,
  product_version: product.version,
  created_at: '2026-12-17T01:00:00Z',
})
const quoted = (designId = 'd_blue'): Quote => ({
  quote_id: 'q_test',
  design_id: designId,
  product_version: product.version,
  total_fen: 98765,
  currency: 'CNY',
  expires_at: '2026-12-17T01:15:00Z',
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function stubFetch() {
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  return fetch
}

describe('浏览器只发送选择，不计价', () => {
  it('先建立会话，读取商品目录，无需调用 Feed', async () => {
    const fetch = stubFetch()
      .mockResolvedValueOnce(Response.json({ user_id: 'u_test' }, { status: 201 }))
      .mockResolvedValueOnce(Response.json(productsExample))
    const slot = createRequestSlot().start()
    expect(await loadDesignCatalog(slot.signal)).toEqual(productsExample.items)
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([
      '/api/v1/sessions',
      '/api/v1/products',
    ])
    expect(fetch.mock.calls[0]?.[1]?.credentials).toBe('same-origin')
  })

  it('保存只发送 Selection；报价只发送 design_id，显示金额直接取服务端', async () => {
    const fetch = stubFetch()
      .mockResolvedValueOnce(Response.json(saved(), { status: 201 }))
      .mockResolvedValueOnce(Response.json(quoted(), { status: 201 }))
    const onSaved = vi.fn()
    const result = await saveAndQuote(blue, null, createRequestSlot().start(), onSaved)
    expect(onSaved).toHaveBeenCalledOnce()
    expect(
      fetch.mock.calls.map(([path, init]) => [path, JSON.parse(String(init?.body))]),
    ).toEqual([
      ['/api/v1/designs', blue],
      ['/api/v1/quotes', { design_id: 'd_blue' }],
    ])
    expect(result?.total_fen).toBe(98765)
  })

  it('可重新打开方案并只重新报价，不对旧方案写入', async () => {
    const fetch = stubFetch()
      .mockResolvedValueOnce(Response.json(saved()))
      .mockResolvedValueOnce(Response.json(quoted()))
    const slot = createRequestSlot().start()
    const existing = await reopenDesign('d_blue', slot.signal)
    expect(await saveAndQuote(blue, existing, slot, vi.fn())).toEqual(quoted())
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([
      '/api/v1/designs/d_blue',
      '/api/v1/quotes',
    ])
  })

  it('让 UI 明确区分需要重新确认的目录版本冲突', async () => {
    stubFetch().mockResolvedValueOnce(Response.json({ code: 'REQUOTE' }, { status: 409 }))
    await expect(quoteDesign(saved(), new AbortController().signal)).rejects.toMatchObject({
      code: 'REQUOTE',
    })
  })

  it.each([
    { design_id: 'other' },
    { product_version: 0 },
    { currency: 'USD' },
    { expires_at: 'garbage' },
    { total_fen: 0.5 },
  ])('不接受与当前方案不匹配的报价：%o', async (change) => {
    stubFetch().mockResolvedValueOnce(Response.json({ ...quoted(), ...change }))
    await expect(quoteDesign(saved(), new AbortController().signal)).rejects.toMatchObject({
      code: 'BAD_RESPONSE',
    })
  })
})

describe('保存和报价竞态', () => {
  it('旧保存迟到时不启动旧报价，也不覆盖新方案', async () => {
    let finishOldSave!: (response: Response) => void
    const fetch = stubFetch()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishOldSave = resolve
          }),
      )
      .mockResolvedValueOnce(Response.json(saved(camel, 'd_camel')))
      .mockResolvedValueOnce(Response.json(quoted('d_camel')))
    const requests = createRequestSlot()
    const old = requests.start()
    const onSaved = vi.fn()
    const oldTask = saveAndQuote(blue, null, old, onSaved)
    const current = await saveAndQuote(camel, null, requests.start(), onSaved)
    finishOldSave(Response.json(saved()))
    expect(await oldTask).toBeNull()
    expect(old.signal.aborted).toBe(true)
    expect(current?.design_id).toBe('d_camel')
    expect(onSaved.mock.calls.map(([design]) => design.design_id)).toEqual(['d_camel'])
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([
      '/api/v1/designs',
      '/api/v1/designs',
      '/api/v1/quotes',
    ])
  })

  it('切换颜色或卸载之后旧报价即使忽略 abort 晚返回也会丢弃', async () => {
    let finishOldQuote!: (response: Response) => void
    stubFetch().mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOldQuote = resolve
        }),
    )
    const requests = createRequestSlot()
    const task = saveAndQuote(blue, saved(), requests.start(), vi.fn())
    requests.cancel()
    finishOldQuote(Response.json(quoted()))
    expect(await task).toBeNull()
  })

  it('UI 发现存档版本已过期时不继续发起报价', async () => {
    const fetch = stubFetch().mockResolvedValueOnce(Response.json(saved()))
    const result = await saveAndQuote(blue, null, createRequestSlot().start(), () => false)
    expect(result).toBeNull()
    expect(fetch).toHaveBeenCalledOnce()
  })
})
