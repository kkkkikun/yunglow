import { canvas2d } from './media'
import type { Look } from './looks'

export type Layers = {
  body: HTMLCanvasElement
  arms: HTMLCanvasElement[]
  flat: HTMLCanvasElement
}

const originals = new Map<string, Promise<HTMLImageElement>>()
function texture(key: string) {
  const cached = originals.get(key)
  if (cached) return cached
  const img = new Image()
  img.src = '/knits/' + key + '.webp'
  const result = img
    .decode()
    .then(() => img)
    .catch((error) => {
      originals.delete(key)
      throw error
    })
  originals.set(key, result)
  return result
}

function knitPattern(ctx: CanvasRenderingContext2D, look: Look) {
  if (look.knit === '平纹') return
  ctx.save()
  ctx.globalCompositeOperation = 'source-atop'
  if (look.knit === '条纹') {
    ctx.fillStyle = '#fff7eaab'
    for (let y = 290; y <= 766; y += 73) ctx.fillRect(0, y, 1000, 19)
  } else {
    ctx.lineWidth = look.knit === '罗纹' ? 3 : 4
    for (const color of ['#160e0a32', '#fff9eb52']) {
      ctx.beginPath()
      ctx.strokeStyle = color
      for (let x = -1000; x < 2000; x += look.knit === '罗纹' ? 9 : 106) {
        ctx.moveTo(x, 0)
        if (look.knit === '罗纹') ctx.lineTo(x, 1000)
        else {
          ctx.lineTo(x + 800, 1000)
          ctx.moveTo(x, 0)
          ctx.lineTo(x - 800, 1000)
        }
      }
      ctx.stroke()
      ctx.translate(3, 0)
    }
  }
  ctx.restore()
}

function sew(ctx: CanvasRenderingContext2D, look: Look) {
  if (!look.leaf && !look.embroidery) return
  ctx.save()
  ctx.translate(634, 344)
  const thread = parseInt(look.color.slice(3, 5), 16) > 145 ? '#604937' : '#f6e0b6'
  ctx.fillStyle = thread
  ctx.strokeStyle = thread
  ctx.shadowColor = '#291b1299'
  ctx.shadowOffsetY = 1.3
  ctx.shadowBlur = 1
  if (look.leaf) {
    ctx.lineWidth = 3.5
    ctx.lineJoin = ctx.lineCap = 'round'
    ctx.stroke(
      new Path2D(
        'M-18 29Q-7 12 16 -23 M-10 17C-30 2 -9 -16 20 -29Q25 13 -10 17 M-6 10L-9 -6 M4 -4L18 -7',
      ),
    )
  } else {
    ctx.font = 'italic bold 32px Georgia, "STKaiti", serif'
    ctx.textAlign = 'center'
    ctx.fillText(look.embroidery, 0, 8, 175)
  }
  ctx.restore()
}

function tint(image: HTMLImageElement, look: Look, size: number) {
  const ctx = canvas2d(size)
  ctx.drawImage(image, 0, 0, size, size)
  const data = ctx.getImageData(0, 0, size, size)
  // 用灰度原稿保留褶皱、高光和针织细节。明暗映射只在换款时重新计算。
  const curve = [1, 3, 5].map((start) => {
    const base = parseInt(look.color.slice(start, start + 2), 16)
    return Uint8ClampedArray.from(
      { length: 256 },
      (_, i) => base + (i - 151) * (i < 151 ? 0.25 + base / 180 : 0.52 + (255 - base) / 350),
    )
  })
  const px = data.data
  for (let i = 0; i < px.length; i += 4) {
    if (!px[i + 3]) continue
    const luminance = px[i]
    px[i] = curve[0][luminance]
    px[i + 1] = curve[1][luminance]
    px[i + 2] = curve[2][luminance]
  }
  ctx.putImageData(data, 0, 0)
  ctx.scale(size / 1000, size / 1000)
  knitPattern(ctx, look)
  if (image.src.endsWith(look.shape + '.webp')) sew(ctx, look)
  return ctx.canvas
}

export function fitWidth(look: Look) {
  return look.cut === '女款' ? 0.96 : look.cut === '男款' ? 1.065 : 1
}

export async function makeLayers(look: Look, size = 1050): Promise<Layers> {
  const images = await Promise.all(
    (look.shape === 'vest' ? [look.shape] : [look.shape, 'left', 'right']).map(texture),
  )
  const [body, ...arms] = images.map((img) => tint(img, look, size))
  const flat = canvas2d(size)
  flat.scale(size / 1000, size / 1000)
  flat.translate(500, 500)
  flat.scale(fitWidth(look) * 0.97, look.cut === '女款' ? 0.965 : 1)
  flat.translate(-500, -500)
  for (const arm of arms) flat.drawImage(arm, 0, 0, 1000, 1000)
  // 后领与织标仅在平铺图显示，试穿时露出原图的颈部。
  flat.fillStyle = look.color
  flat.beginPath()
  flat.moveTo(392, 100)
  flat.quadraticCurveTo(490, 83, 608, 100)
  flat.lineTo(607, 380)
  flat.lineTo(393, 380)
  flat.closePath()
  flat.fill()
  const shadow = flat.createLinearGradient(0, 87, 0, 292)
  shadow.addColorStop(0, '#29180840')
  shadow.addColorStop(0.06, '#21160685')
  shadow.addColorStop(1, '#281d1545')
  flat.fillStyle = shadow
  flat.fill()
  flat.fillStyle = '#e8e0d1'
  flat.fillRect(455, 111, 90, 24)
  flat.fillStyle = '#44382a'
  flat.font = '12px Georgia'
  flat.textAlign = 'center'
  flat.fillText('Y U N G L O W', 500, 128, 78)
  flat.drawImage(body, 0, 0, 1000, 1000)
  return { body, arms, flat: flat.canvas }
}
