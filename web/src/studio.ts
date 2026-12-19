export const views = [
  'design',
  'tryon',
  'stylist',
  'saved',
  'profile',
  'discover',
  'stage',
] as const
export type View = (typeof views)[number]

export function studioUrl(view: View, sku?: string, scene?: string) {
  const query = new URLSearchParams({ view })
  if (sku) query.set('sku', sku)
  if (sku && scene) query.set('scene', scene)
  return '/studio?' + query
}

export function studioEntry(query: string) {
  const params = new URLSearchParams(query)
  const view = views.find((v) => v === params.get('view')) ?? 'design'
  return { view, sku: params.get('sku') ?? '', scene: params.get('scene') ?? undefined }
}
