export type GarmentSample = {
  id: string
  gender: '女款' | '男款'
  categoryId: number
  category: string
  design: string
  colorCode: string
  color: string
  colorHex: string
  preview: string
  vtonImage: string
  mask: string
  modelWidth: number
  modelHeight: number
  displayable: boolean
  randomizable: boolean
  tryOnReady: boolean
  assetSource: string
}

let samplesPromise: Promise<GarmentSample[]> | null = null

export function loadGarmentSamples(signal?: AbortSignal): Promise<GarmentSample[]> {
  if (!samplesPromise) {
    samplesPromise = fetch('/garments/catalog.json')
      .then(async (response) => {
        if (!response.ok) throw new Error('暂时无法读取试衣样衣目录')
        const items = (await response.json()) as GarmentSample[]
        if (
          !Array.isArray(items) ||
          items.length !== 1000 ||
          !items.every(
            (item) =>
              /^[WM]\d{2}-[A-D]-C\d{2}-S$/.test(item.id) &&
              typeof item.category === 'string' &&
              typeof item.displayable === 'boolean' &&
              typeof item.randomizable === 'boolean' &&
              typeof item.tryOnReady === 'boolean' &&
              item.preview.startsWith('/garments/') &&
              item.vtonImage.startsWith('/garments/') &&
              item.mask.startsWith('/garments/'),
          )
        )
          throw new Error('试衣样衣目录数据不完整')
        return items
      })
      .catch((error: unknown) => {
        samplesPromise = null
        throw error
      })
  }
  if (!signal) return samplesPromise
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
  return Promise.race([
    samplesPromise,
    new Promise<never>((_, reject) =>
      signal.addEventListener(
        'abort',
        () => reject(new DOMException('Aborted', 'AbortError')),
        {
          once: true,
        },
      ),
    ),
  ])
}

export function sampleCategories(samples: GarmentSample[]) {
  return [...new Map(samples.map((item) => [item.categoryId, item.category])).entries()].sort(
    ([a], [b]) => a - b,
  )
}

export function tryOnSelection(top: GarmentSample | null, bottom: GarmentSample | null) {
  const modelItem = (item: GarmentSample | null) =>
    item
      ? {
          id: item.id,
          gender: item.gender,
          categoryId: item.categoryId,
          category: item.category,
          design: item.design,
          colorCode: item.colorCode,
          imageUrl: item.vtonImage,
          maskUrl: item.mask,
          previewUrl: item.preview,
          width: item.modelWidth,
          height: item.modelHeight,
        }
      : null
  return {
    source: 'user-supplied-garment-samples',
    selected: modelItem(top ?? bottom),
    outfit:
      top || bottom
        ? {
            top: modelItem(top),
            bottom: modelItem(bottom),
            colorCode: top?.colorCode ?? bottom?.colorCode,
          }
        : null,
  }
}
