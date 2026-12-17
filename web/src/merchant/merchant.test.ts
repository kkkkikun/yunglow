import { afterEach, describe, expect, it, vi } from 'vitest'
import { MerchantApiError, merchantLogin, updateMerchantProduct } from './api'
import { yuanToFen } from './money'

afterEach(() => vi.unstubAllGlobals())

describe('商家工作台请求', () => {
  it('使用独立商家会话端点提交凭据', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ merchant_id: 'm_test' }, { status: 201 }))
    vi.stubGlobal('fetch', fetch)

    await expect(merchantLogin('shop', 'secret')).resolves.toEqual({ merchant_id: 'm_test' })
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/merchant/sessions',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        body: JSON.stringify({ account: 'shop', password: 'secret' }),
      }),
    )
  })

  it('按版本号发送商品变更，保留整数分金额', async () => {
    const updated = { product_id: 'p1', version: 5 }
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(updated))
    vi.stubGlobal('fetch', fetch)
    const changes = {
      skus: [{ sku_id: 's1', color_name: '暖棕', swatch_hex: '#A87952', base_fen: 12990 }],
    }

    await expect(updateMerchantProduct('p1', 4, changes)).resolves.toEqual(updated)
    const [path, init] = fetch.mock.calls[0]!
    expect(path).toBe('/api/v1/merchant/products/p1')
    expect(init?.method).toBe('PATCH')
    expect(JSON.parse(String(init?.body))).toEqual({ version: 4, changes })
  })

  it('将乐观锁冲突作为可识别错误抛出', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(Response.json({ code: 'VERSION_CONFLICT' }, { status: 409 })),
    )

    const pending = updateMerchantProduct('p1', 2, { name: '新款名' })
    await expect(pending).rejects.toBeInstanceOf(MerchantApiError)
    await expect(pending).rejects.toMatchObject({
      code: 'VERSION_CONFLICT',
      status: 409,
    })
  })
})

describe('元与分转换', () => {
  it.each([
    ['0', 0],
    ['12', 1200],
    ['12.3', 1230],
    ['12.34', 1234],
  ])('%s 元转换成整数分', (yuan, fen) => {
    expect(yuanToFen(yuan)).toBe(fen)
  })

  it.each(['-1', '1.234', '1e3', '01.20', ''])('拒绝无效金额 %s', (yuan) => {
    expect(yuanToFen(yuan)).toBeNull()
  })
})
