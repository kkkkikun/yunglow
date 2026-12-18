import type { PoseFrame, PoseLandmark } from './garment'

export type Hand = { points: readonly PoseLandmark[]; label?: string }
const fingers = [
  [1, 2, 3, 4],
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20],
]

// 使用原始未镜像视频。手模型按自拍图标左右，故需对换左右手标签。
export function alignHands(frame: PoseFrame, detected: readonly Hand[]): PoseFrame {
  const pts = frame.landmarks
  if (!pts[11] || !pts[12] || !detected.length) return frame
  const dist = (a: PoseLandmark, b: PoseLandmark) =>
    Math.hypot((a.x - b.x) * frame.width, (a.y - b.y) * frame.height)
  const span = Math.max(20, dist(pts[11], pts[12]))
  const landmarks = [...pts]
  const hands: Hand[] = []
  const pairs = detected
    .flatMap((hand) => {
      const p = hand.points
      if (p.length !== 21 || p.some((q) => !Number.isFinite(q.x + q.y))) return []
      const w = p[0]
      return [11, 12].map((id) => {
        const elbow = pts[id + 2],
          wrist = pts[id + 4]
        const visible = (q: PoseLandmark) => q && (q.visibility ?? 1) > 0.48
        const penalty = hand.label && hand.label !== (id === 11 ? 'Right' : 'Left') ? 0.32 : 0
        const anchor = visible(elbow) ? elbow : pts[id]
        const cost =
          Math.min(1, dist(w, anchor) / span) * 0.45 +
          penalty +
          (visible(wrist) ? Math.min(dist(w, wrist) / span, 0.9) : 0.4)
        return { hand, id, cost }
      })
    })
    .sort((a, b) => a.cost - b.cost)
  const used = new Set<number>()
  for (const { hand, id } of pairs) {
    if (used.has(id) || hands.includes(hand)) continue
    const w = hand.points[0]
    const shoulder = pts[id]
    if (dist(shoulder, w) > span * 1.95) continue
    used.add(id)
    hands.push(hand)
    const old = pts[id + 4]
    // 手掌模型的 z 相对腕点，不能直接当作姿态模型深度。
    const z =
      (old?.visibility ?? 0) > 0.45 ? old.z : (shoulder.z ?? 0) - (span * 0.55) / frame.width
    landmarks[id + 4] = { x: w.x, y: w.y, visibility: 1, z }
    const elbow = pts[id + 2]
    if (!elbow || (elbow.visibility ?? 1) < 0.55 || elbow.y > 1.06) {
      // 托腮时肘常在桌面或画面外，保持下垂，不将袖口外推。
      const side = Math.sign(shoulder.x - pts[23 - id].x)
      landmarks[id + 2] = {
        x: shoulder.x * 0.75 + w.x * 0.25 + (side * 0.095 * span) / frame.width,
        y: Math.max(
          shoulder.y + (0.65 * span) / frame.height,
          w.y + (0.48 * span) / frame.height,
        ),
        visibility: 0.92,
        z: shoulder.z,
      }
    }
  }
  return { ...frame, landmarks, hands }
}

// 只擦除衣片层，底下的同一帧相机画面自然显出手掌和手指。
export function revealHands(ctx: CanvasRenderingContext2D, frame: PoseFrame) {
  if (!frame.hands?.length) return
  ctx.save()
  ctx.globalCompositeOperation = 'destination-out'
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const hand of frame.hands) {
    const p = hand.points.map((q) => ({ x: q.x * frame.width, y: q.y * frame.height }))
    const palm = Math.max(
      Math.hypot(p[5].x - p[17].x, p[5].y - p[17].y),
      0.68 * Math.hypot(p[0].x - p[9].x, p[0].y - p[9].y),
    )
    const path = (indices: number[]) => {
      ctx.beginPath()
      ctx.moveTo(p[indices[0]].x, p[indices[0]].y)
      for (const i of indices.slice(1)) ctx.lineTo(p[i].x, p[i].y)
    }
    ctx.lineWidth = palm * 0.29
    path([0, 1, 2, 5, 9, 13, 17, 0])
    ctx.fill()
    ctx.stroke()
    for (const finger of fingers) {
      ctx.lineWidth = palm * (finger[0] === 1 ? 0.26 : 0.195)
      path(finger)
      ctx.stroke()
    }
  }
  ctx.restore()
}
