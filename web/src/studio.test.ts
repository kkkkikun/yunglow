import { describe, it, expect } from 'vitest'
import { studioUrl, studioEntry } from './studio'
import { catalog } from './collection'
import products from '../../contracts/examples/products.json'
import { choose } from './design/design'

describe('橱窗与商家目录', () => {
  it('商品、颜色和灵感热点按原始标识交接', () => {
    const rows = catalog(products.items)
    expect(rows.length).toBeGreaterThan(1)
    for (const row of rows) {
      expect(row.sku).toBe(row.id)
      const entry = studioEntry(studioUrl('design', row.sku, 'scene + /&').split('?')[1])
      expect(entry.scene).toBe('scene + /&')
      const preview = choose(products.items, entry.sku)
      expect(preview?.sku.sku_id).toBe(row.id)
      expect(preview?.product.product_id).toBe(row.productId)
      expect(preview?.sku.color_name).toBe(row.colorName)
    }
  })
  it('不展示未授权或售罄商品', () => {
    const product = products.items[0]
    expect(catalog([{ ...product, authorized: false }])).toEqual([])
    expect(
      catalog([{ ...product, skus: product.skus.map((s) => ({ ...s, stock: 0 })) }]),
    ).toEqual([])
  })
  it('未知页面不会进入门店模式，也不把未绑定样衣作为报价依据', () => {
    expect(studioEntry('?view=other').view).toBe('design')
    expect(studioUrl('design', undefined, 'sample')).toBe('/studio?view=design')
  })
})
