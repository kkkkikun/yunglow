import { canvas2d } from './media'
import type { Look } from './looks'

export type Layers = {
  body: HTMLCanvasElement
  arms: HTMLCanvasElement[]
  flat: HTMLCanvasElement
}

import { photoFor } from '../shoots'
export function fitWidth(look: Look) {
  if (look.sampleAsset) return look.sampleAsset.gender === '男款' ? 1.065 : 0.96
  return look.cut === '女款' ? 0.96 : look.cut === '男款' ? 1.065 : 1
}
export async function makeLayers(look: Look, size = 1050): Promise<Layers> {
  if (look.sampleAsset) {
    const [img, mask] = await Promise.all(
      [look.sampleAsset.vtonImage, look.sampleAsset.mask].map(async (src) => {
        const image = new Image()
        image.src = src
        await image.decode()
        return image
      }),
    )
    const scale = Math.min(size / img.naturalWidth, size / img.naturalHeight)
    const width = img.naturalWidth * scale
    const height = img.naturalHeight * scale
    const x = (size - width) / 2
    const y = (size - height) / 2
    const flat = canvas2d(size)
    flat.drawImage(img, x, y, width, height)
    flat.globalCompositeOperation = 'destination-in'
    flat.drawImage(mask, x, y, width, height)
    flat.globalCompositeOperation = 'source-over'
    const body = canvas2d(size)
    body.scale(size / 1000, size / 1000)
    body.translate(-17, -16)
    body.drawImage(flat.canvas, 0, 0, 1000, 1000)
    return { body: body.canvas, arms: [], flat: flat.canvas }
  }
  const shot = photoFor(look)
  const img = new Image()
  img.src = shot.photo
  await img.decode()
  const flat = canvas2d(size)
  flat.drawImage(img, 0, 0, size, size)
  const body = canvas2d(size)
  body.scale(size / 1000, size / 1000)
  body.translate(-17, -16)
  body.clip(new Path2D(shot.edge))
  body.drawImage(img, 0, 0, 1000, 1000)
  return { body: body.canvas, arms: [], flat: flat.canvas }
}
