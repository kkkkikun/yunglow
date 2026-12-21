import { shoots } from './shoots'
import local from './examples/local.json'
import { initialLook, palette, styles, type Look, type Shape } from './fitting/looks'
import { sellableSkus, type Preview, type Product } from './design/design'
export const art = (id: number) => '/art/DSC0' + id + '.webp'
export const photos = Array.from(
  { length: 8 },
  (_, index) => `/art/featured-${String(index + 1).padStart(2, '0')}.webp`,
)
export const modes = ['精选', '新品', '女装', '男装', '配饰', '穿搭灵感']
export const groups = ['新品', '女装', '男装', '中性', '配饰']
export const types = [
  '羊绒套头衫',
  '羊绒开衫',
  '羊绒大衣',
  '羊绒外套',
  '羊绒马甲',
  '羊绒裤装',
  '羊绒裙装',
  '羊绒套装',
  '羊绒围巾',
]
export const mock = import.meta.env.VITE_USE_MOCK === 'true'
export type Item = {
  id: string
  title: string
  group: string
  type: number
  look: Look
  photo?: string
  detail: string
  colors: string[]
  sizes: string[]
  sku?: string
  productId?: string
  colorName?: string
}
function sample(
  id: string,
  type: number,
  shape: Shape,
  c: number,
  detail: number,
  title = '',
  group = '女装',
): Item {
  const color = palette[c][1]
  const look: Look = {
    ...initialLook,
    shape,
    name: title,
    cut: group === '男装' ? '男款' : group === '中性' ? '中性' : '女款',
    color,
  }
  return {
    id,
    type,
    title: title || styles[shape].name,
    group,
    look,
    colors: [color, ...palette.map((x) => x[1]).filter((x) => x !== color)].slice(0, 5),
    sizes: ['S', 'M', 'L', 'XL'],
    detail: photos[detail],
  }
}
const editorialByStyle: Record<string, string> = {
  camel: photos[4],
  pine: photos[5],
  ivory: photos[0],
  blue: photos[7],
  man: photos[1],
  mist: photos[3],
  oat: photos[6],
}
const samples: Item[] = [
  ...shoots.map((s) => ({
    ...sample(
      s.id,
      0,
      s.look.shape,
      0,
      0,
      s.name,
      s.look.cut === '男款' ? '男装' : s.look.cut === '女款' ? '女装' : '中性',
    ),
    look: s.look,
    photo: editorialByStyle[s.id] ?? s.photo,
    detail: s.detail,
    colors: [s.look.color],
  })),
  {
    ...sample('style8', 8, 'crewneck', 5, 5, '林间印花羊绒围巾', '配饰'),
    photo: photos[2],
    sizes: [],
    colors: [],
  },
]
export const supports = (i: Item) => !!i.sku || [0, 1, 4].includes(i.type)
export function catalog(products: Product[]) {
  const entries = products.flatMap((p) =>
    sellableSkus(p)
      .filter((s) => s.photo_url)
      .map((s) => {
        const n = p.name
        const type = [
          /套头|圆领|高领|拉链/,
          /开衫/,
          /大衣/,
          /外套/,
          /马甲|背心/,
          /裤/,
          /裙/,
          /套装/,
          /围巾|披肩/,
        ].findIndex((r) => r.test(n))
        const shape =
          type === 1
            ? 'cardigan'
            : type === 4
              ? 'vest'
              : /高领/.test(n)
                ? 'turtleneck'
                : /拉链/.test(n)
                  ? 'halfzip'
                  : 'crewneck'
        const item = sample(
          s.sku_id,
          type,
          shape,
          0,
          0,
          n,
          type === 8 ? '配饰' : /男/.test(n) ? '男装' : /女/.test(n) ? '女装' : '中性',
        )
        item.photo = item.detail = s.photo_url
        item.sku = s.sku_id
        item.productId = p.product_id
        item.colorName = s.color_name
        item.look.color = /^#[0-9a-f]{6}$/i.test(s.swatch_hex || '')
          ? s.swatch_hex!.toLowerCase()
          : initialLook.color
        item.colors = [item.look.color]
        item.sizes = s.size ? [s.size] : []
        return item
      }),
  )
  return mock ? [...local.items.map(imported), ...samples] : entries
}
export function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem('erdos:' + key) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}
export function write(key: string, data: unknown) {
  try {
    localStorage.setItem('erdos:' + key, JSON.stringify(data))
    return true
  } catch {
    return false
  }
}

type LocalEntry = { id: string; group: string; title: string; type: number; url: string }
function imported(x: LocalEntry) {
  const shape =
    x.type === 1
      ? 'cardigan'
      : x.type === 4
        ? 'vest'
        : x.title.includes('高领')
          ? 'turtleneck'
          : x.title.includes('拉链')
            ? 'halfzip'
            : 'crewneck'
  const color = palette.findIndex(([name]) => x.title.includes(name))
  return {
    ...sample(x.id, x.type, shape, Math.max(0, color), 0, x.title, x.group),
    photo: x.url,
    detail: x.url,
    colors: color < 0 ? [] : [palette[color][1]],
    sizes: [],
  }
}

// 只接受商家目录中的精确匹配。商品失效时不能回退到目录首款。
export function checkoutSelection(
  products: Product[],
  item: Item,
  scene?: string,
): Preview | null {
  const product = products.find((p) => p.product_id === item.productId)
  if (!product || !item.sku) return null
  const sku = sellableSkus(product).find((s) => s.sku_id === item.sku)
  return sku ? { product, sku, craft: null, scene_id: scene ?? null } : null
}
