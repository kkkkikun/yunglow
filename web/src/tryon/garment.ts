export type PoseLandmark = {
  x: number
  y: number
  visibility?: number
}

export type PoseFrame = {
  timestamp: number
  width: number
  height: number
  mirrored: boolean
  landmarks: readonly PoseLandmark[]
}

export type Point = { x: number; y: number }
export type Polygon = Point[]

export type MeshTriangle = {
  source: [Point, Point, Point]
  destination: [Point, Point, Point]
}

export type GarmentGeometry = {
  sleeves: Polygon[]
  body: Polygon
  motif: Point
  triangles: MeshTriangle[]
}

export type GarmentAppearance = {
  color: string
  craft: 'none' | 'leaf'
}

const MIN_VISIBILITY = 0.35
const LEFT_SHOULDER = 11
const RIGHT_SHOULDER = 12
const LEFT_ELBOW = 13
const RIGHT_ELBOW = 14
const LEFT_WRIST = 15
const RIGHT_WRIST = 16
const LEFT_HIP = 23
const RIGHT_HIP = 24

function landmark(frame: PoseFrame, index: number): Point | undefined {
  const item = frame.landmarks[index]
  if (!item || (item.visibility ?? 1) < MIN_VISIBILITY) return undefined
  if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) return undefined
  return { x: item.x * frame.width, y: item.y * frame.height }
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

function interpolate(a: Point, b: Point, amount: number): Point {
  return { x: a.x + (b.x - a.x) * amount, y: a.y + (b.y - a.y) * amount }
}

function offset(point: Point, vector: Point, amount: number): Point {
  return { x: point.x + vector.x * amount, y: point.y + vector.y * amount }
}

function unitPerpendicular(start: Point, end: Point): Point {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const length = Math.hypot(dx, dy) || 1
  return { x: -dy / length, y: dx / length }
}

function segmentPolygon(start: Point, end: Point, radius: number): Polygon {
  const normal = unitPerpendicular(start, end)
  return [
    offset(start, normal, radius),
    offset(end, normal, radius * 0.72),
    offset(end, normal, -radius * 0.72),
    offset(start, normal, -radius),
  ]
}

function sleeveGeometry(
  shoulder: Point,
  elbow: Point | undefined,
  wrist: Point | undefined,
  radius: number,
): Polygon[] {
  if (!elbow) return []
  const upper = segmentPolygon(shoulder, elbow, radius)
  if (!wrist) return [upper]
  return [...[upper], segmentPolygon(elbow, wrist, radius * 0.72)]
}

function sourcePoint(x: number, y: number): Point {
  return { x, y }
}

function segmentTriangles(
  start: Point,
  end: Point,
  radius: number,
  sourceBounds: { left: number; right: number; top: number; bottom: number },
): MeshTriangle[] {
  const normal = unitPerpendicular(start, end)
  const destination = [
    offset(start, normal, radius),
    offset(end, normal, radius * 0.72),
    offset(end, normal, -radius * 0.72),
    offset(start, normal, -radius),
  ]
  const source = [
    sourcePoint(sourceBounds.left, sourceBounds.top),
    sourcePoint(sourceBounds.right, sourceBounds.top),
    sourcePoint(sourceBounds.right, sourceBounds.bottom),
    sourcePoint(sourceBounds.left, sourceBounds.bottom),
  ]
  return [
    {
      source: [source[0], source[1], source[2]],
      destination: [destination[0], destination[1], destination[2]],
    },
    {
      source: [source[0], source[2], source[3]],
      destination: [destination[0], destination[2], destination[3]],
    },
  ]
}

export function buildGarmentGeometry(frame: PoseFrame): GarmentGeometry | undefined {
  if (frame.width < 1 || frame.height < 1 || frame.landmarks.length <= LEFT_HIP)
    return undefined

  const leftShoulder = landmark(frame, LEFT_SHOULDER)
  const rightShoulder = landmark(frame, RIGHT_SHOULDER)
  const leftHip = landmark(frame, LEFT_HIP)
  const rightHip = landmark(frame, RIGHT_HIP)
  if (!leftShoulder || !rightShoulder || !leftHip || !rightHip) return undefined

  const shoulderSpan = Math.hypot(
    rightShoulder.x - leftShoulder.x,
    rightShoulder.y - leftShoulder.y,
  )
  if (shoulderSpan < 12) return undefined

  const hipCenter = midpoint(leftHip, rightHip)
  const torsoDirection = {
    x: (hipCenter.x - midpoint(leftShoulder, rightShoulder).x) / Math.max(frame.height, 1),
    y: (hipCenter.y - midpoint(leftShoulder, rightShoulder).y) / Math.max(frame.height, 1),
  }
  const leftHem = offset(leftHip, torsoDirection, 7)
  const rightHem = offset(rightHip, torsoDirection, 7)
  const shoulderInset = shoulderSpan * 0.035
  const body: Polygon = [
    offset(leftShoulder, { x: -1, y: 0 }, shoulderInset),
    offset(rightShoulder, { x: 1, y: 0 }, shoulderInset),
    offset(rightHem, { x: 1, y: 0 }, shoulderSpan * 0.015),
    offset(leftHem, { x: -1, y: 0 }, shoulderSpan * 0.015),
  ]

  const sleeveRadius = shoulderSpan * 0.16
  const leftElbow = landmark(frame, LEFT_ELBOW)
  const rightElbow = landmark(frame, RIGHT_ELBOW)
  const leftWrist = landmark(frame, LEFT_WRIST)
  const rightWrist = landmark(frame, RIGHT_WRIST)
  const sleeves = [
    ...sleeveGeometry(leftShoulder, leftElbow, leftWrist, sleeveRadius),
    ...sleeveGeometry(rightShoulder, rightElbow, rightWrist, sleeveRadius),
  ]

  const torsoRows = [
    [leftShoulder, rightShoulder],
    [interpolate(leftShoulder, leftHip, 0.55), interpolate(rightShoulder, rightHip, 0.55)],
    [leftHem, rightHem],
  ]
  const columns = [0, 0.5, 1]
  const sourceRows = [0.04, 0.5, 0.96]
  const triangles: MeshTriangle[] = []
  const sleeveTriangles: MeshTriangle[] = []
  for (let row = 0; row < 2; row += 1) {
    for (let column = 0; column < 2; column += 1) {
      const topLeft = interpolate(torsoRows[row][0], torsoRows[row][1], columns[column])
      const topRight = interpolate(torsoRows[row][0], torsoRows[row][1], columns[column + 1])
      const bottomLeft = interpolate(
        torsoRows[row + 1][0],
        torsoRows[row + 1][1],
        columns[column],
      )
      const bottomRight = interpolate(
        torsoRows[row + 1][0],
        torsoRows[row + 1][1],
        columns[column + 1],
      )
      const sourceTop = sourceRows[row]
      const sourceBottom = sourceRows[row + 1]
      const sourceLeft = columns[column]
      const sourceRight = columns[column + 1]
      triangles.push(
        {
          source: [
            sourcePoint(sourceLeft, sourceTop),
            sourcePoint(sourceRight, sourceTop),
            sourcePoint(sourceRight, sourceBottom),
          ],
          destination: [topLeft, topRight, bottomRight],
        },
        {
          source: [
            sourcePoint(sourceLeft, sourceTop),
            sourcePoint(sourceRight, sourceBottom),
            sourcePoint(sourceLeft, sourceBottom),
          ],
          destination: [topLeft, bottomRight, bottomLeft],
        },
      )
    }
  }

  if (leftElbow) {
    sleeveTriangles.push(
      ...segmentTriangles(leftShoulder, leftElbow, sleeveRadius, {
        left: 0.02,
        right: 0.24,
        top: 0.04,
        bottom: 0.48,
      }),
    )
    if (leftWrist) {
      sleeveTriangles.push(
        ...segmentTriangles(leftElbow, leftWrist, sleeveRadius * 0.72, {
          left: 0.02,
          right: 0.24,
          top: 0.52,
          bottom: 0.96,
        }),
      )
    }
  }
  if (rightElbow) {
    sleeveTriangles.push(
      ...segmentTriangles(rightShoulder, rightElbow, sleeveRadius, {
        left: 0.76,
        right: 0.98,
        top: 0.04,
        bottom: 0.48,
      }),
    )
    if (rightWrist) {
      sleeveTriangles.push(
        ...segmentTriangles(rightElbow, rightWrist, sleeveRadius * 0.72, {
          left: 0.76,
          right: 0.98,
          top: 0.52,
          bottom: 0.96,
        }),
      )
    }
  }

  return {
    sleeves,
    body,
    triangles: [...sleeveTriangles, ...triangles],
    motif: {
      x: hipCenter.x,
      y: (midpoint(leftShoulder, rightShoulder).y + hipCenter.y) / 2,
    },
  }
}

function tracePolygon(context: CanvasRenderingContext2D, polygon: Polygon): void {
  if (!polygon.length) return
  context.beginPath()
  context.moveTo(polygon[0].x, polygon[0].y)
  for (const point of polygon.slice(1)) context.lineTo(point.x, point.y)
  context.closePath()
}

function drawLeafMotif(context: CanvasRenderingContext2D, point: Point, size: number): void {
  context.save()
  context.translate(point.x, point.y)
  context.strokeStyle = '#e8d5a6'
  context.fillStyle = 'rgba(232, 213, 166, 0.24)'
  context.lineWidth = Math.max(1, size * 0.04)
  context.beginPath()
  context.moveTo(0, size * 0.5)
  context.bezierCurveTo(size * 0.9, size * 0.25, size * 0.65, -size * 0.7, 0, -size * 0.5)
  context.bezierCurveTo(-size * 0.6, -size * 0.1, -size * 0.55, size * 0.3, 0, size * 0.5)
  context.fill()
  context.stroke()
  context.beginPath()
  context.moveTo(0, size * 0.45)
  context.lineTo(0, -size * 0.42)
  context.stroke()
  context.restore()
}

export function drawGarment(
  context: CanvasRenderingContext2D,
  frame: PoseFrame,
  appearance: GarmentAppearance,
  texture: HTMLCanvasElement,
): boolean {
  const geometry = buildGarmentGeometry(frame)
  if (!geometry) {
    context.clearRect(0, 0, frame.width, frame.height)
    return false
  }

  context.clearRect(0, 0, frame.width, frame.height)
  context.save()
  if (frame.mirrored) {
    context.translate(frame.width, 0)
    context.scale(-1, 1)
  }
  const textureWidth = texture.width
  const textureHeight = texture.height
  for (const triangle of geometry.triangles) {
    const source = triangle.source.map((point) => ({
      x: point.x * textureWidth,
      y: point.y * textureHeight,
    })) as [Point, Point, Point]
    const transform = affineTransformFromTriangles(source, triangle.destination)
    if (!transform) continue
    context.save()
    tracePolygon(context, triangle.destination)
    context.clip()
    context.transform(
      transform.a,
      transform.b,
      transform.c,
      transform.d,
      transform.e,
      transform.f,
    )
    context.drawImage(texture, 0, 0)
    context.restore()
  }
  if (appearance.craft === 'leaf') drawLeafMotif(context, geometry.motif, frame.width * 0.035)
  context.restore()
  return true
}

export type AffineTransform = {
  a: number
  b: number
  c: number
  d: number
  e: number
  f: number
}

export function affineTransformFromTriangles(
  source: readonly [Point, Point, Point],
  destination: readonly [Point, Point, Point],
): AffineTransform | undefined {
  const [p1, p2, p3] = source
  const [q1, q2, q3] = destination
  const denominator = p1.x * (p2.y - p3.y) + p2.x * (p3.y - p1.y) + p3.x * (p1.y - p2.y)
  if (Math.abs(denominator) < 0.001) return undefined

  const a = (q1.x * (p2.y - p3.y) + q2.x * (p3.y - p1.y) + q3.x * (p1.y - p2.y)) / denominator
  const c = (q1.x * (p3.x - p2.x) + q2.x * (p1.x - p3.x) + q3.x * (p2.x - p1.x)) / denominator
  const e =
    (q1.x * (p2.x * p3.y - p3.x * p2.y) +
      q2.x * (p3.x * p1.y - p1.x * p3.y) +
      q3.x * (p1.x * p2.y - p2.x * p1.y)) /
    denominator
  const b = (q1.y * (p2.y - p3.y) + q2.y * (p3.y - p1.y) + q3.y * (p1.y - p2.y)) / denominator
  const d = (q1.y * (p3.x - p2.x) + q2.y * (p1.x - p3.x) + q3.y * (p2.x - p1.x)) / denominator
  const f =
    (q1.y * (p2.x * p3.y - p3.x * p2.y) +
      q2.y * (p3.x * p1.y - p1.x * p3.y) +
      q3.y * (p1.x * p2.y - p2.x * p1.y)) /
    denominator
  return { a, b, c, d, e, f }
}

export function createKnitTexture(color: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 384
  const context = canvas.getContext('2d')
  if (!context) throw new Error('无法创建本地测试织物纹理。')
  context.fillStyle = color
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.strokeStyle = 'rgba(255, 249, 228, 0.28)'
  context.lineWidth = 2
  for (let row = 8; row < canvas.height; row += 12) {
    for (let column = 6; column < canvas.width; column += 10) {
      const offsetX = row % 24 === 8 ? 0 : 5
      context.beginPath()
      context.ellipse(column + offsetX, row, 3, 4, 0, 0, Math.PI * 2)
      context.stroke()
    }
  }
  return canvas
}
