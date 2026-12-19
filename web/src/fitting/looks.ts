import { allowedCrafts, sellableSkus, type Preview, type Product } from '../design/design'
import type { GarmentSample } from './garments'

export const styles = {
  crewneck: { name: '经典圆领羊绒衫', short: '圆领', tint: '#b89069' },
  turtleneck: { name: '堆叠高领羊绒衫', short: '高领', tint: '#e4ded1' },
  cardigan: { name: 'V 领羊绒开衫', short: '开衫', tint: '#788575' },
  vest: { name: '轻盈羊绒背心', short: '背心', tint: '#b5aba0' },
  halfzip: { name: '半拉链羊绒衫', short: '半拉链', tint: '#aaa397' },
}
export type Shape = keyof typeof styles
export const shapes = Object.keys(styles) as Shape[]
export const cuts = ['女款', '男款', '中性'] as const
export const knits = ['平纹', '罗纹', '菱格', '条纹'] as const
export const palette = [
  ['燕麦白', '#e8dfce'],
  ['浅驼棕', '#bf9973'],
  ['经典驼', '#a87952'],
  ['雾玫瑰', '#c99e9b'],
  ['松石绿', '#728476'],
  ['湖蓝', '#305a83'],
  ['酒红', '#743b42'],
  ['雾灰', '#aaa79d'],
] as const

export type Look = {
  photoId?: number
  shape: Shape
  cut: (typeof cuts)[number]
  color: string
  knit: (typeof knits)[number]
  leaf: boolean
  embroidery: string
  name: string
  sampleAsset?: GarmentSample
  bottomAsset?: GarmentSample
}

export const initialLook: Look = {
  shape: 'crewneck',
  cut: '女款',
  color: '#a87952',
  knit: '平纹',
  leaf: false,
  embroidery: '',
  name: '',
}

export function styleName(look: Look) {
  return look.name || styles[look.shape].name
}

const photoColors: Record<string, string> = {
  '#182e29': '松绿',
  '#a2bdce': '雾蓝',
  '#39393b': '炭灰',
  '#c3af91': '燕麦色',
  '#573b32': '咖色拼条',
  '#f3ecd8': '象牙白',
}
export function colorName(color: string) {
  return (
    photoColors[color] ??
    palette.find((p) => p[1] === color.toLowerCase())?.[0] ??
    color.toUpperCase()
  )
}

export function details(look: Look) {
  return [
    look.knit,
    look.leaf ? '叶纹刺绣' : look.embroidery ? '刺绣「' + look.embroidery + '」' : '无刺绣',
  ].join(' · ')
}

export function signature(look: Look) {
  return JSON.stringify([
    look.shape,
    look.cut,
    look.color,
    look.knit,
    look.leaf,
    look.embroidery,
    look.name,
    ...(look.sampleAsset ? [look.sampleAsset.id] : []),
    ...(look.bottomAsset ? [look.bottomAsset.id] : []),
    ...(look.photoId ? [look.photoId] : []),
  ])
}

export function setShape(look: Look, shape: Shape): Look {
  if (look.shape === shape) return look
  return { ...look, shape, name: '', leaf: false, embroidery: '' }
}

export function shuffle(look: Look, rng = Math.random): Look {
  const options = shapes.filter((shape) => shape !== look.shape)
  const swatches = palette.filter((p) => p[1] !== look.color)
  return {
    ...initialLook,
    cut: look.cut,
    shape: options[Math.floor(rng() * options.length)],
    color: swatches[Math.floor(rng() * swatches.length)][1],
  }
}

export function isLook(value: unknown): value is Look {
  if (!value || typeof value !== 'object') return false
  const v = value as Look
  return (
    shapes.includes(v.shape) &&
    cuts.includes(v.cut) &&
    knits.includes(v.knit) &&
    typeof v.leaf === 'boolean' &&
    typeof v.name === 'string' &&
    v.name.length <= 24 &&
    typeof v.color === 'string' &&
    /^#[0-9a-f]{6}$/i.test(v.color) &&
    typeof v.embroidery === 'string' &&
    v.embroidery.length <= 8 &&
    [v.sampleAsset, v.bottomAsset].every(
      (asset) =>
        !asset ||
        (/^[WM]\d{2}-[A-D]-C\d{2}-S$/.test(asset.id) &&
          typeof asset.mask === 'string' &&
          asset.mask.startsWith('/garments/') &&
          typeof asset.preview === 'string' &&
          asset.preview.startsWith('/garments/') &&
          typeof asset.vtonImage === 'string' &&
          asset.vtonImage.startsWith('/garments/')),
    ) &&
    (!v.leaf || !v.embroidery)
  )
}

// 版型仅影响预览轮廓。当前契约中只有圆领 M 码的两个测试 SKU 和一个可选工艺。
export function matchSku(look: Look, products: Product[]): Preview | null {
  if (look.shape !== 'crewneck' || look.knit !== '平纹' || look.embroidery || look.name)
    return null
  const product = products.find((item) => item.product_id === 'test-cashmere-crewneck')
  if (!product) return null
  const sku = sellableSkus(product).find(
    (item) => item.swatch_hex?.toLowerCase() === look.color && item.size === 'M',
  )
  if (!sku) return null
  const craft = look.leaf
    ? allowedCrafts(product, sku).find((c) => c.craft_id === 'test-leaf-embroidery')
    : null
  if (look.leaf && !craft) return null
  return { product, sku, craft: craft ?? null, scene_id: null }
}

export function loadWardrobe(): Look[] {
  try {
    const value = JSON.parse(localStorage.getItem('yunglow:looks:v1') ?? '[]')
    return Array.isArray(value) ? value.filter(isLook) : []
  } catch {
    return []
  }
}

export function storeWardrobe(looks: Look[]) {
  try {
    localStorage.setItem('yunglow:looks:v1', JSON.stringify(looks))
    return true
  } catch {
    return false
  }
}
