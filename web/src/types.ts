export type Sku = {
  sku_id: string
  product_id: string
  color_name: string
  base_fen: number
  photo_url: string
  image_kind: 'real_photo'
  size?: string
  swatch_hex?: string
  texture_url?: string
}

export type Scene = {
  scene_id: string
  image_url: string
  image_kind: 'ai_inspiration'
  tags: string[]
  reason: string
  hotspots: { x: number; y: number; sku_id: string; sku?: Sku }[]
}
