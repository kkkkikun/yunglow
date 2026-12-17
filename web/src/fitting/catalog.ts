import type { Shape } from './looks'

export type GarmentCatalogItem = {
  code: string
  silhouette: string
  detail: string
}

// 这里只保存现有版型的展示文字，不复制商品或 SKU 数据。
export const garmentCatalog: Record<Shape, GarmentCatalogItem> = {
  crewneck: {
    code: '01',
    silhouette: '圆领 · 长袖',
    detail: '基础日常款',
  },
  turtleneck: {
    code: '02',
    silhouette: '高领 · 长袖',
    detail: '冬季保暖款',
  },
  cardigan: {
    code: '03',
    silhouette: 'V 领 · 开襟',
    detail: '叠穿搭配款',
  },
  vest: {
    code: '04',
    silhouette: '无袖 · 套头',
    detail: '轻盈叠穿款',
  },
  halfzip: {
    code: '05',
    silhouette: '立领 · 半拉链',
    detail: '休闲功能款',
  },
}

export function catalogItem(shape: Shape) {
  return garmentCatalog[shape]
}
