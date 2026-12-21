import {
  isSameSelection,
  type Product,
  type Quote,
  type SavedDesign,
  type Selection,
} from './design'

export class DesignApiError extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

async function request<Result>(
  path: string,
  signal: AbortSignal,
  data?: object,
): Promise<Result> {
  const response = await fetch(`/api/v1${path}`, {
    signal,
    credentials: 'same-origin',
    ...(data === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        }),
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new DesignApiError(typeof error?.code === 'string' ? error.code : 'REQUEST_FAILED')
  }
  return (await response.json()) as Result
}

export async function loadDesignCatalog(signal: AbortSignal): Promise<Product[]> {
  await request('/sessions', signal, {})
  const products: Product[] = []
  const visited = new Set<string>()
  let cursor: string | null = null
  do {
    const page: { items: Product[]; next_cursor?: string | null } = await request(
      cursor ? `/products?cursor=${encodeURIComponent(cursor)}` : '/products',
      signal,
    )
    products.push(...page.items)
    cursor = page.next_cursor ?? null
    if (cursor && visited.has(cursor)) throw new DesignApiError('REQUEST_FAILED')
    if (cursor) visited.add(cursor)
  } while (cursor)
  return products
}

export function reopenDesign(id: string, signal: AbortSignal): Promise<SavedDesign> {
  return request(`/designs/${encodeURIComponent(id)}`, signal)
}

export async function saveDesign(
  selection: Selection,
  signal: AbortSignal,
): Promise<SavedDesign> {
  const saved = await request<SavedDesign>('/designs', signal, {
    sku_id: selection.sku_id,
    craft_id: selection.craft_id,
    scene_id: selection.scene_id,
    ...(selection.embroidery_text
      ? {
          embroidery_text: selection.embroidery_text,
          embroidery_position: selection.embroidery_position,
          embroidery_color: selection.embroidery_color,
        }
      : {}),
  })
  if (!saved.design_id || !isSameSelection(saved, selection)) {
    throw new DesignApiError('BAD_RESPONSE')
  }
  return saved
}

export async function quoteDesign(saved: SavedDesign, signal: AbortSignal): Promise<Quote> {
  const quote = await request<Quote>('/quotes', signal, { design_id: saved.design_id })
  if (
    !quote.quote_id ||
    quote.design_id !== saved.design_id ||
    quote.product_version !== saved.product_version ||
    quote.currency !== 'CNY' ||
    !Number.isSafeInteger(quote.total_fen) ||
    quote.total_fen < 0 ||
    !Number.isFinite(Date.parse(quote.expires_at))
  ) {
    throw new DesignApiError('BAD_RESPONSE')
  }
  return quote
}

export async function saveAndQuote(
  selection: Selection,
  existing: SavedDesign | null,
  slot: { signal: AbortSignal; active: () => boolean },
  onSaved: (design: SavedDesign) => boolean | void,
): Promise<Quote | null> {
  const { signal, active } = slot
  const design =
    existing && isSameSelection(existing, selection)
      ? existing
      : await saveDesign(selection, signal)
  if (!active() || onSaved(design) === false) return null
  const quote = await quoteDesign(design, signal)
  return active() ? quote : null
}
