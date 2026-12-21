export type Sku = {
  sku_id: string
  product_id: string
  color_name: string
  size?: string
  swatch_hex?: string
  photo_url: string
  texture_url?: string
  stock: number
  allowed_craft_ids: string[]
}

export type Craft = {
  craft_id: string
  name: string
  position?: string
  overlay_url?: string
  extra_fen?: number
  enabled: boolean
}

export type Product = {
  product_id: string
  name: string
  fabric?: string
  authorized: boolean
  version: number
  skus: Sku[]
  crafts: Craft[]
}

export type EmbroideryPosition = 'left_chest' | 'sleeve'
export type EmbroideryColor = 'warm_gold' | 'ivory' | 'dark_brown'
export type Selection = {
  sku_id: string
  craft_id: string | null
  scene_id: string | null
  embroidery_text?: string | null
  embroidery_position?: EmbroideryPosition | null
  embroidery_color?: EmbroideryColor | null
}
export type SavedDesign = Selection & {
  design_id: string
  product_version: number
  created_at: string
}
export type Quote = {
  quote_id: string
  design_id: string
  product_version: number
  total_fen: number
  currency: 'CNY'
  expires_at: string
}

export type Preview = {
  product: Product
  sku: Sku
  craft: Craft | null
  scene_id: string | null
  embroidery_text?: string | null
  embroidery_position?: EmbroideryPosition | null
  embroidery_color?: EmbroideryColor | null
}

export function sellableSkus(product: Product): Sku[] {
  if (!product.authorized) return []
  return product.skus.filter((sku) => sku.product_id === product.product_id && sku.stock > 0)
}

export function allowedCrafts(product: Product, sku: Sku): Craft[] {
  return product.crafts.filter(
    (craft) => craft.enabled && sku.allowed_craft_ids.includes(craft.craft_id),
  )
}

export function choose(
  products: Product[],
  preferredSkuId?: string,
  preferredCraftId?: string | null,
): Preview | null {
  let first: Preview | null = null
  for (const product of products) {
    const skus = sellableSkus(product)
    if (skus.length > 0 && !first)
      first = { product, sku: skus[0], craft: null, scene_id: null }
    const sku = skus.find((item) => item.sku_id === preferredSkuId)
    if (sku) {
      const craft = allowedCrafts(product, sku).find(
        (item) => item.craft_id === preferredCraftId,
      )
      return { product, sku, craft: craft ?? null, scene_id: null }
    }
  }
  return first
}

export function selectionFor(preview: Preview): Selection {
  const selection: Selection = {
    sku_id: preview.sku.sku_id,
    craft_id: preview.craft?.craft_id ?? null,
    scene_id: preview.scene_id,
  }
  if (preview.embroidery_text) {
    selection.embroidery_text = preview.embroidery_text
    selection.embroidery_position = preview.embroidery_position
    selection.embroidery_color = preview.embroidery_color
  }
  return selection
}

export function isSameSelection(a: Selection, b: Selection): boolean {
  return (
    a.sku_id === b.sku_id &&
    a.craft_id === b.craft_id &&
    a.scene_id === b.scene_id &&
    (a.embroidery_text ?? null) === (b.embroidery_text ?? null) &&
    (a.embroidery_position ?? null) === (b.embroidery_position ?? null) &&
    (a.embroidery_color ?? null) === (b.embroidery_color ?? null)
  )
}

export function matchingSavedDesignId(
  saved: SavedDesign | null,
  selection: Selection | null,
): string | undefined {
  return saved && selection && isSameSelection(saved, selection) ? saved.design_id : undefined
}

export function usableSavedDesign(saved: SavedDesign, preview: Preview): boolean {
  return (
    saved.product_version === preview.product.version &&
    isSameSelection(saved, selectionFor(preview))
  )
}

// 请求失效的含义是忽略响应，而不是断言服务端未保存。
export function createRequestSlot() {
  let current: AbortController | null = null
  return {
    cancel() {
      current?.abort()
      current = null
    },
    start() {
      current?.abort()
      const controller = new AbortController()
      current = controller
      return { signal: controller.signal, active: () => current === controller }
    },
  }
}
