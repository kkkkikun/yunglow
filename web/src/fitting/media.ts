export const acceptedImages = 'image/jpeg,image/png,image/webp'
export function canvas2d(width: number, height = width) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('当前设备无法绘制试穿画面')
  return ctx
}

// 只在本机解码，缩小到可预览的分辨率，同时去掉照片原有的元数据。
export async function localImage(file: File, maxSide = 1600): Promise<HTMLCanvasElement> {
  if (!acceptedImages.split(',').includes(file.type) || !file.size)
    throw new Error('请使用 JPG、PNG 或 WebP 图片')
  if (file.size > 16 * 1024 * 1024) throw new Error('请使用 16 MB 以内的图片')
  const img = new Image()
  const url = URL.createObjectURL(file)
  try {
    img.src = url
    await img.decode()
    if (
      !img.naturalHeight ||
      !img.naturalWidth ||
      img.naturalHeight * img.naturalWidth > 48000000
    )
      throw new Error()
    const factor = Math.min(1, maxSide / Math.max(img.naturalHeight, img.naturalWidth))
    const ctx = canvas2d(
      Math.max(1, Math.round(img.naturalWidth * factor)),
      Math.max(1, Math.round(img.naturalHeight * factor)),
    )
    ctx.drawImage(img, 0, 0, ctx.canvas.width, ctx.canvas.height)
    return ctx.canvas
  } catch {
    throw new Error('图片无法读取或尺寸过大，请换一张清晰的正面照')
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function sampleColor(pixels: Uint8ClampedArray) {
  const colors: number[][] = [[], [], []]
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue
    colors.forEach((list, channel) => list.push(pixels[i + channel]))
  }
  if (!colors[0].length) return null
  return (
    '#' +
    colors
      .map((values) => {
        values.sort((a, b) => a - b)
        return values[Math.floor(values.length / 2)].toString(16).padStart(2, '0')
      })
      .join('')
  )
}

export function pickColor(image: HTMLCanvasElement, x = 0.5, y = 0.5) {
  const ctx = canvas2d(24)
  const size = Math.max(1, Math.min(image.width, image.height) * 0.12)
  ctx.drawImage(
    image,
    image.width * x - size / 2,
    image.height * y - size / 2,
    size,
    size,
    0,
    0,
    24,
    24,
  )
  return sampleColor(ctx.getImageData(0, 0, 24, 24).data)
}

export function frameBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('无法生成当前画面，请重试'))
    }, 'image/png'),
  )
}
