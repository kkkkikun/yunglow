import { describe, it, expect } from 'vitest'

import { catalog, checkoutSelection } from './collection'
import products from '../../contracts/examples/products.json'

describe('橱窗与商家目录', () => {
  it('商品、颜色和灵感热点按原始标识交接', () => {
    const rows = catalog(products.items)
    expect(rows.length).toBeGreaterThan(1)
    for (const row of rows) {
      expect(row.sku).toBe(row.id)
      const preview = checkoutSelection(products.items, row, 'scene + /&')
      expect(preview?.scene_id).toBe('scene + /&')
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
  it('不将目录中失效或未绑定的款式替换为其他商品', () => {
    const first = catalog(products.items)[0]
    expect(checkoutSelection([], first)).toBeNull()
    expect(checkoutSelection(products.items, { ...first, sku: undefined })).toBeNull()
    expect(checkoutSelection(products.items, { ...first, sku: 'missing' })).toBeNull()
  })
})
