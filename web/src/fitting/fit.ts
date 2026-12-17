import type { Layers } from './knit'

export type Point = { x: number; y: number }
export type Joint = Point & { visibility?: number }
export type Fit = {
  left: Point
  right: Point
  waist: Point
  arms: [Point, Point, Point, Point] | null
}
export type Adjust = { x: number; y: number; scale: number }
export const neutral: Adjust = { x: 0, y: 0, scale: 1 }
const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const gap = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

export function estimate(
  points: Joint[] | undefined,
  w: number,
  h: number,
  mirror = false,
): Fit | null {
  if (!points || points.length < 25) return null
  const good = (i: number) =>
    (points[i].visibility ?? 1) > 0.48 && Number.isFinite(points[i].x + points[i].y)
  if (!good(11) || !good(12)) return null
  const toPixel = (i: number) => ({
    x: w * (mirror ? 1 - points[i].x : points[i].x),
    y: points[i].y * h,
  })
  const [l, r] = toPixel(11).x < toPixel(12).x ? [11, 12] : [12, 11]
  const left = toPixel(l),
    right = toPixel(r)
  const centre = mid(left, right)
  const width = gap(left, right)
  if (
    width < w * 0.075 ||
    width > w * 1.35 ||
    right.x - left.x < width * 0.6 ||
    centre.y < 0 ||
    centre.y > h * 0.96
  )
    return null
  const hip = mid(toPixel(23), toPixel(24))
  const waist =
    good(23) && good(24) && hip.y - centre.y > width * 0.95 && hip.y - centre.y < width * 2.35
      ? hip
      : { x: centre.x + (left.y - right.y) * 0.7, y: centre.y + width * 1.51 }
  const armIndices = [l + 2, l + 4, r + 2, r + 4]
  // 关键点丢失或单段距离异常时保留随躯干移动的完整袖子。
  const joints = armIndices.map(toPixel)
  const segments = [
    gap(left, joints[0]),
    gap(joints[0], joints[1]),
    gap(right, joints[2]),
    gap(joints[2], joints[3]),
  ]
  const arms =
    armIndices.every(good) && segments.every((n) => n > width * 0.1 && n < width * 1.52)
      ? (joints as Fit['arms'])
      : null
  return { left, right, waist, arms }
}

export function smooth(old: Fit | null, current: Fit): Fit {
  if (!old || gap(old.left, current.left) > gap(current.left, current.right) * 0.68)
    return current
  const blend = (a: Point, b: Point) => {
    const t = Math.min(
      0.83,
      0.24 + (gap(a, b) / Math.max(1, gap(current.left, current.right))) * 4,
    )
    return { x: a.x * (1 - t) + b.x * t, y: a.y * (1 - t) + b.y * t }
  }
  const previous = old.arms
  return {
    left: blend(old.left, current.left),
    right: blend(old.right, current.right),
    waist: blend(old.waist, current.waist),
    arms:
      current.arms && previous
        ? (current.arms.map((b, i) => blend(previous[i], b)) as Fit['arms'])
        : current.arms,
  }
}

export function defaultFit(w: number, h: number): Fit {
  const span = Math.min(w * 0.41, h * 0.325)
  return {
    left: { x: w / 2 - span / 2, y: h * 0.34 },
    right: { x: w / 2 + span / 2, y: h * 0.34 },
    waist: { x: w / 2, y: h * 0.34 + span * 1.44 },
    arms: null,
  }
}

// 衣片使用 1000 × 1000 坐标。肩线沿双肩倾斜，纵向跟随髋部，袖子在肘部独立旋转。
export function drawFit(
  ctx: CanvasRenderingContext2D,
  layers: Layers,
  fit: Fit,
  adjust: Adjust,
  cut: number,
) {
  const { left, right, waist, arms } = fit
  const centre = mid(left, right)
  const span = gap(left, right)
  const xx = ((right.x - left.x) / 429) * cut,
    xy = ((right.y - left.y) / 429) * cut
  const yx = (waist.x - centre.x) / 650,
    yy = (waist.y - centre.y) / 643
  ctx.save()
  ctx.translate(centre.x + adjust.x * ctx.canvas.width, centre.y + adjust.y * ctx.canvas.height)
  ctx.scale(adjust.scale, adjust.scale)
  ctx.translate(-centre.x, -centre.y)
  ctx.save()
  ctx.transform(xx, xy, yx, yy, centre.x - 500 * xx - 206 * yx, centre.y - 500 * xy - 206 * yy)
  if (!arms) for (const arm of layers.arms) ctx.drawImage(arm, 0, 0, 1000, 1000)
  ctx.drawImage(layers.body, 0, 0, 1000, 1000)
  ctx.restore()
  if (arms) {
    layers.arms.forEach((sleeve, i) => {
      const sign = i === 0 ? -1 : 1
      const root = { x: centre.x + sign * 224 * xx, y: centre.y + sign * 224 * xy }
      const elbow = arms[2 * i],
        wrist = arms[2 * i + 1]
      const drawSegment = (
        from: Point,
        to: Point,
        start: Point,
        end: Point,
        top: number,
        bottom: number,
      ) => {
        const length = gap(from, to)
        if (length < 1 || length > span * 1.6) return
        ctx.save()
        ctx.translate(from.x, from.y)
        ctx.rotate(Math.atan2(to.y - from.y, to.x - from.x) - Math.PI / 2)
        ctx.scale((span / 428) * cut, length / (end.y - start.y))
        ctx.transform(1, 0, -(end.x - start.x) / (end.y - start.y), 1, 0, 0)
        ctx.translate(-start.x, -start.y)
        ctx.drawImage(
          sleeve,
          0,
          (top * sleeve.height) / 1000,
          sleeve.width,
          ((bottom - top) * sleeve.height) / 1000,
          0,
          top,
          1000,
          bottom - top,
        )
        ctx.restore()
      }
      const shoulderPoint = { x: 500 + sign * 246, y: 205 }
      const elbowPoint = { x: 500 + sign * 330, y: 541 }
      const cuff = { x: 500 + sign * 425, y: 895 }
      drawSegment(root, elbow, shoulderPoint, elbowPoint, 0, 572)
      drawSegment(elbow, wrist, elbowPoint, cuff, 515, 950)
    })
  }
  ctx.restore()
}
