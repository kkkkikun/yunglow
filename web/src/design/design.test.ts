import { describe, expect, it } from 'vitest'
import productsExample from '../../../contracts/examples/products.json'
import {
  allowedCrafts,
  choose,
  isSameSelection,
  matchingSavedDesignId,
  selectionFor,
  sellableSkus,
  usableSavedDesign,
  type SavedDesign,
} from './design'

const product = productsExample.items[0]

describe('直接选款', () => {
  it('默认可直接选择一个商品，不依赖 Feed 或场景', () => {
    expect(selectionFor(choose([product])!)).toEqual({
      sku_id: product.skus[0].sku_id,
      craft_id: null,
      scene_id: null,
    })
  })

  it('将刺绣字段放入选择，并将文字变化纳入保存方案相等判断', () => {
    const preview = {
      ...choose([product])!,
      embroidery_text: '暖绒',
      embroidery_position: 'left_chest' as const,
      embroidery_color: 'warm_gold' as const,
    }
    const selection = selectionFor(preview)
    expect(selection).toMatchObject({
      scene_id: null,
      embroidery_text: '暖绒',
      embroidery_position: 'left_chest',
      embroidery_color: 'warm_gold',
    })
    const saved: SavedDesign = {
      ...selection,
      design_id: 'd_text',
      product_version: product.version,
      created_at: '2026-12-17T01:00:00Z',
    }
    expect(matchingSavedDesignId(saved, selection)).toBe('d_text')
    expect(isSameSelection(selection, { ...selection, embroidery_text: '有光' })).toBe(false)
  })

  it('只显示当前商品实际可售的尺码和颜色', () => {
    const varied = {
      ...product,
      skus: [
        product.skus[0],
        { ...product.skus[1], stock: 0 },
        { ...product.skus[1], product_id: 'other-product' },
      ],
    }
    expect(sellableSkus(varied)).toEqual([product.skus[0]])
    expect(choose([varied], product.skus[1].sku_id)?.sku).toEqual(product.skus[0])
    expect(choose([{ ...varied, authorized: false }])).toBeNull()
  })

  it('换色后清除该 SKU 不可使用及已关闭的工艺', () => {
    const craft = product.crafts[0]
    const changed = {
      ...product,
      skus: [product.skus[0], { ...product.skus[1], allowed_craft_ids: [] }],
    }
    const first = choose([changed], changed.skus[0].sku_id, craft.craft_id)!
    const next = choose([changed], changed.skus[1].sku_id, craft.craft_id)!
    expect(first.craft).toEqual(craft)
    expect(next.craft).toBeNull()
    expect(
      allowedCrafts({ ...changed, crafts: [{ ...craft, enabled: false }] }, first.sku),
    ).toEqual([])
  })

  it('仅复用仍属于同一选择和目录版本的保存方案', () => {
    const preview = choose([product])!
    const saved: SavedDesign = {
      ...selectionFor(preview),
      design_id: 'd_test',
      product_version: product.version,
      created_at: '2026-12-17T01:00:00Z',
    }
    expect(usableSavedDesign(saved, preview)).toBe(true)
    expect(usableSavedDesign({ ...saved, product_version: 0 }, preview)).toBe(false)
    expect(usableSavedDesign({ ...saved, craft_id: 'stale' }, preview)).toBe(false)
    expect(usableSavedDesign(saved, choose([product], product.skus[1].sku_id)!)).toBe(false)
  })

  it('SKU 或工艺切换后不把旧保存方案交给定制页重开', () => {
    const preview = choose([product], product.skus[0].sku_id, product.crafts[0].craft_id)!
    const saved: SavedDesign = {
      ...selectionFor(preview),
      design_id: 'd_saved',
      product_version: product.version,
      created_at: '2026-12-17T01:00:00Z',
    }

    expect(matchingSavedDesignId(saved, selectionFor(preview))).toBe('d_saved')
    expect(
      matchingSavedDesignId(saved, {
        ...selectionFor(preview),
        sku_id: product.skus[1].sku_id,
      }),
    ).toBeUndefined()
    expect(
      matchingSavedDesignId(saved, {
        ...selectionFor(preview),
        craft_id: null,
      }),
    ).toBeUndefined()
  })
})
