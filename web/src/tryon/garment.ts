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

export type GarmentGeometry = {
  sleeves: Polygon[]
  body: Polygon
  motif: Point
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
  const sleeves = [
    ...sleeveGeometry(
      leftShoulder,
      landmark(frame, LEFT_ELBOW),
      landmark(frame, LEFT_WRIST),
      sleeveRadius,
    ),
    ...sleeveGeometry(
      rightShoulder,
      landmark(frame, RIGHT_ELBOW),
      landmark(frame, RIGHT_WRIST),
      sleeveRadius,
    ),
  ]

  return {
    sleeves,
    body,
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

function drawKnitLines(
  context: CanvasRenderingContext2D,
  polygon: Polygon,
  color: string,
  width: number,
  height: number,
): void {
  context.save()
  tracePolygon(context, polygon)
  context.clip()
  context.strokeStyle = 'rgba(255, 249, 228, 0.18)'
  context.lineWidth = Math.max(1, width * 0.006)
  const step = Math.max(7, width * 0.09)
  for (let x = -height; x < width + height; x += step) {
    context.beginPath()
    context.moveTo(x, 0)
    context.lineTo(x + height * 0.5, height)
    context.stroke()
  }
  context.restore()
  context.strokeStyle = color
  context.lineWidth = Math.max(1, width * 0.008)
  tracePolygon(context, polygon)
  context.stroke()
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
  const garmentPolygons = [...geometry.sleeves, geometry.body]
  for (const polygon of garmentPolygons) {
    context.fillStyle = appearance.color
    tracePolygon(context, polygon)
    context.fill()
    drawKnitLines(context, polygon, 'rgba(67, 72, 55, 0.44)', frame.width, frame.height)
  }
  if (appearance.craft === 'leaf') drawLeafMotif(context, geometry.motif, frame.width * 0.035)
  context.restore()
  return true
}
