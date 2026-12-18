const WIDTH = 1080
const HEIGHT = 1440
const FRAME = { x: 64, y: 208, width: 952, height: 840 }
const PHOTO = { x: 64, y: 1094, width: 174, height: 174 }
const MAX_IMAGE_BYTES = 25 * 1024 * 1024
const MAX_IMAGE_PIXELS = 24_000_000
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])

export interface PosterInput {
  /** 由用户选定的本地合成试穿画面，不接受网址或视频流。 */
  frame: Blob
  productPhoto?: Blob
  productName: string
  colorName: string
  craftName: string
  embroideryText?: string
  brandLabel: string
  /** 素材未获本用途授权前保持为 true。 */
  testMaterial: boolean
}

interface DecodedImage {
  source: CanvasImageSource
  width: number
  height: number
  close(): void
}

interface PosterRuntime {
  canvas(): HTMLCanvasElement
  decode(blob: Blob): Promise<DecodedImage>
}

const browserRuntime: PosterRuntime = {
  canvas: () => document.createElement('canvas'),
  async decode(blob) {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob)
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        close: () => bitmap.close(),
      }
    }
    const url = URL.createObjectURL(blob)
    const img = new Image()
    try {
      img.src = url
      await img.decode()
      return {
        source: img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        close: () => URL.revokeObjectURL(url),
      }
    } catch (error) {
      URL.revokeObjectURL(url)
      throw error
    }
  },
}

function checkBlob(blob: Blob): void {
  if (
    !(blob instanceof Blob) ||
    !IMAGE_TYPES.has(blob.type) ||
    blob.size === 0 ||
    blob.size > MAX_IMAGE_BYTES
  ) {
    throw new Error('请使用有效的本地 PNG、JPEG 或 WebP 图片（不超过 25 MiB）。')
  }
}

async function decodeChecked(blob: Blob, runtime: PosterRuntime): Promise<DecodedImage> {
  const image = await runtime.decode(blob)
  if (
    !Number.isSafeInteger(image.width) ||
    image.width < 1 ||
    !Number.isSafeInteger(image.height) ||
    image.height < 1 ||
    image.width * image.height > MAX_IMAGE_PIXELS
  ) {
    image.close()
    throw new Error('图片分辨率超出海报处理范围。')
  }
  return image
}

function drawContained(
  ctx: CanvasRenderingContext2D,
  image: DecodedImage,
  box: { x: number; y: number; width: number; height: number },
): void {
  ctx.fillStyle = '#1d2836'
  ctx.fillRect(box.x, box.y, box.width, box.height)
  const scale = Math.min(box.width / image.width, box.height / image.height)
  const width = image.width * scale
  const height = image.height * scale
  ctx.drawImage(
    image.source,
    box.x + (box.width - width) / 2,
    box.y + (box.height - height) / 2,
    width,
    height,
  )
}

function label(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  width: number,
  style: string,
  color: string,
): void {
  ctx.font = `${style} system-ui, sans-serif`
  ctx.fillStyle = color
  const chars = Array.from(value.trim().replace(/\s+/gu, ' ')).slice(0, 180)
  const line = chars.join('')
  if (ctx.measureText(line).width <= width) {
    ctx.fillText(line, x, y)
    return
  }
  let clipped = line
  while (chars.length > 0 && ctx.measureText(`${clipped}…`).width > width) {
    chars.pop()
    clipped = chars.join('')
  }
  ctx.fillText(`${clipped}…`, x, y)
}

function encodePng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob?.type === 'image/png' && blob.size > 0) resolve(blob)
      else reject(new Error('浏览器未能生成 PNG 海报。'))
    }, 'image/png')
  })
}

function checkCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException('海报生成已取消。', 'AbortError')
}

export async function renderPoster(
  input: PosterInput,
  runtime = browserRuntime,
  signal?: AbortSignal,
): Promise<File> {
  checkCancelled(signal)
  checkBlob(input.frame)
  if (input.productPhoto) checkBlob(input.productPhoto)
  const frame = await decodeChecked(input.frame, runtime)
  let photo: DecodedImage | undefined
  let canvas: HTMLCanvasElement | undefined
  try {
    checkCancelled(signal)
    if (input.productPhoto) photo = await decodeChecked(input.productPhoto, runtime)
    checkCancelled(signal)
    canvas = runtime.canvas()
    canvas.width = WIDTH
    canvas.height = HEIGHT
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('浏览器不支持海报绘图。')

    ctx.fillStyle = '#101824'
    ctx.fillRect(0, 0, WIDTH, HEIGHT)
    label(ctx, input.brandLabel || 'Yunglow', 64, 92, 952, '700 42px', '#fff7e6')
    label(ctx, '本地试穿效果 · 非合身预测', 64, 160, 952, '500 32px', '#c6d3e3')
    drawContained(ctx, frame, FRAME)
    if (photo) {
      drawContained(ctx, photo, PHOTO)
      label(
        ctx,
        input.testMaterial ? '商品测试图' : '商品资料图',
        64,
        1304,
        174,
        '500 27px',
        '#c6d3e3',
      )
    }

    const x = photo ? 272 : 64
    const textWidth = WIDTH - 64 - x
    label(ctx, input.productName, x, 1150, textWidth, '700 44px', '#fff7e6')
    label(ctx, `颜色：${input.colorName}`, x, 1213, textWidth, '500 32px', '#dbe8f4')
    label(ctx, `工艺：${input.craftName}`, x, 1268, textWidth, '500 32px', '#dbe8f4')
    if (input.embroideryText) {
      label(ctx, `刺绣文字：${input.embroideryText}`, x, 1320, textWidth, '600 30px', '#f2d8a2')
    }
    label(
      ctx,
      input.testMaterial ? '隔离测试素材 · 不代表企业授权商品' : '本地生成 · 原始画面未上传',
      64,
      input.embroideryText ? 1390 : 1380,
      952,
      '600 30px',
      '#f9c78e',
    )
    const png = await encodePng(canvas)
    checkCancelled(signal)
    return new File([png], 'yunglow-tryon.png', { type: 'image/png' })
  } finally {
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
    photo?.close()
    frame.close()
  }
}

interface ShareRuntime {
  canShare?: (data: ShareData) => boolean
  share?: (data: ShareData) => Promise<void>
}

export type ShareResult = 'shared' | 'cancelled' | 'unsupported' | 'failed'

export function canSharePoster(file: File, runtime: ShareRuntime = navigator): boolean {
  try {
    return typeof runtime.share === 'function' && runtime.canShare?.({ files: [file] }) === true
  } catch {
    return false
  }
}

export async function sharePoster(
  file: File,
  runtime: ShareRuntime = navigator,
): Promise<ShareResult> {
  if (!runtime.share || !canSharePoster(file, runtime)) return 'unsupported'
  try {
    await runtime.share({ files: [file] })
    return 'shared'
  } catch (error) {
    return typeof error === 'object' &&
      error !== null &&
      'name' in error &&
      error.name === 'AbortError'
      ? 'cancelled'
      : 'failed'
  }
}
