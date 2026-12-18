import type { Point, PoseFrame, MeshTriangle } from './garment'

// #30 M01-A 圆领样衣，坐标基于 576×725 的原图和同尺寸灰度 Mask。
// 只绑定隔离测试 SKU，不替换商家目录中的其他商品。
const samples: Record<string, string> = {
  'test-crewneck-blue-m': 'M01-A-C14-S',
  'test-crewneck-camel-m': 'M01-A-C04-S',
}
const cache = new Map<string, HTMLCanvasElement>()
export function sampleTexture(
  sku: string | undefined,
  load: (url: string) => HTMLImageElement | undefined,
) {
  if (!sku || !Object.hasOwn(samples, sku)) return
  const path = '/test-assets/fit/' + samples[sku]
  if (cache.has(path)) return cache.get(path)
  const photo = load(path + '.jpg')
  const mask = load(path + '.png')
  if (
    !photo ||
    !mask ||
    [photo, mask].some((i) => i.naturalWidth !== 576 || i.naturalHeight !== 725)
  )
    return
  const canvas = document.createElement('canvas')
  canvas.width = 576
  canvas.height = 725
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.drawImage(mask, 0, 0)
  const alpha = ctx.getImageData(0, 0, 576, 725).data
  ctx.drawImage(photo, 0, 0)
  const pixels = ctx.getImageData(0, 0, 576, 725)
  for (let i = 0; i < alpha.length; i += 4) pixels.data[i + 3] = alpha[i]
  ctx.putImageData(pixels, 0, 0)
  // 移除平铺照片中后领的内侧，保留前领罗纹。
  ctx.globalCompositeOperation = 'destination-out'
  ctx.beginPath()
  ctx.moveTo(216, 0)
  ctx.bezierCurveTo(205, 87, 367, 87, 358, 0)
  ctx.fill()
  cache.set(path, canvas)
  return canvas
}

type Row = { src: [Point, Point]; dst: [Point, Point] }
function strip(rows: Row[]): MeshTriangle[] {
  const result: MeshTriangle[] = []
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1],
      b = rows[i]
    result.push(
      { source: [a.src[0], a.src[1], b.src[1]], destination: [a.dst[0], a.dst[1], b.dst[1]] },
      { source: [a.src[0], b.src[1], b.src[0]], destination: [a.dst[0], b.dst[1], b.dst[0]] },
    )
  }
  return result
}
const mix = (a: Point, b: Point, t: number) => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
})
function axis(a: Point, b: Point) {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
  return { x: (b.x - a.x) / len, y: (b.y - a.y) / len }
}
const move = (p: Point, n: Point, k: number) => ({ x: p.x + n.x * k, y: p.y + n.y * k })
export function fitPullover(frame: PoseFrame, span: number, hips: [Point, Point]) {
  const at = (i: number) => ({
    x: frame.landmarks[i].x * frame.width,
    y: frame.landmarks[i].y * frame.height,
  })
  const valid = (i: number) => {
    const p = frame.landmarks[i]
    return p && (p.visibility ?? 1) >= 0.35 && Number.isFinite(p.x) && Number.isFinite(p.y)
  }
  const l = at(11).x < at(12).x ? 11 : 12,
    r = 23 - l
  const top = mix(at(l), at(r), 0.5),
    hip = mix(...hips, 0.5)
  const across = axis(at(l), at(r)),
    down = { x: -across.y, y: across.x }
  // 转肩时用躯干长度补偿投影收窄，保留腋下和腰围余量。
  const size = Math.max(
    span,
    Math.min(span * 1.35, Math.hypot(hip.x - top.x, hip.y - top.y) * 0.69),
  )
  const waist = Math.max(0.66 * size, Math.abs(hips[0].x - hips[1].x) * 0.78)
  function row(y: number, x: number, center: Point, w: number, tilt: number): Row {
    const n = { x: across.x, y: across.y * tilt }
    return {
      src: [
        { x, y },
        { x: 576 - x, y },
      ],
      dst: [move(center, n, -w), move(center, n, w)],
    }
  }
  // 衣身与袖山共用同一条弧形缝线。原图的袖窿阴影连续映射到上臂。
  const rows = [
    row(0, 78, move(top, down, -0.27 * size), size * 0.65, 1),
    row(90, 80, move(top, down, -0.025 * size), size * 0.643, 1),
    row(185, 108, mix(top, hip, 0.145), size * 0.595, 0.9),
    row(280, 121, mix(top, hip, 0.31), size * 0.567, 0.8),
    row(342, 128, mix(top, hip, 0.43), size * 0.578, 0.7),
    row(377, 131, mix(top, hip, 0.51), waist * 0.92, 0.54),
    row(490, 131, mix(top, hip, 0.77), waist * 0.95, 0.4),
    row(588, 123, mix(top, hip, 0.99), waist, 0.25),
    row(671, 127, move(hip, down, 0.22 * size), waist * 0.96, 0.15),
  ]

  // 锁定胸前和领口，只让袖窿附近的布料随上臂牵引。
  const centerRows = rows.map(({ src, dst }) => ({
    src: [mix(...src, 0.32), mix(...src, 0.68)] as [Point, Point],
    dst: [mix(...dst, 0.32), mix(...dst, 0.68)] as [Point, Point],
  }))
  const upper: MeshTriangle[] = [],
    lower: MeshTriangle[] = []
  const arms: {
    id: number
    depth: number
    upper: MeshTriangle[]
    lower: MeshTriangle[]
    elbow: Point
    wrist: Point
    shoulder: Point
    cross: number
  }[] = []
  for (const side of [-1, 1]) {
    const id = side < 0 ? l : r
    const shoulder = move(at(id), across, side * 0.093 * size)
    // 手肘出画时沿肩膀自然下垂，置信度变化不突然切换袖子方向。
    const confidence = (i: number) =>
      valid(i) ? Math.min(1, ((frame.landmarks[i].visibility ?? 1) - 0.35) / 0.35) : 0
    // 手腕靠近镜头时识别置信度可能降低，避免从腕点往肘部延长线回拉。
    const track = (k: number) => (valid(k) ? Math.min(1, confidence(k) * 2.5) : 0)
    const depth = (k: number) => (frame.landmarks[k]?.z ?? 0) * track(k)
    const near = (k: number) =>
      Math.min(1, Math.max(0, ((depth(id) - depth(k)) * frame.width) / size - 0.14)) * track(k)
    const reach = near(id + 4)
    const forward = near(id + 2)
    const rest = move(move(shoulder, down, 0.79 * size), across, side * 0.135 * size)
    // 近景可能只看得到手腕，按上臂自然下垂估算肘部。
    const visibleWrist = valid(id + 4)
    const estimated = visibleWrist
      ? mix(rest, move(mix(shoulder, at(id + 4), 0.28), down, size * 0.59), track(id + 4))
      : rest
    const measured = valid(id + 2) ? mix(estimated, at(id + 2), track(id + 2)) : estimated
    const cuff = move(measured, axis(shoulder, measured), 0.68 * size)
    const wrist = valid(id + 4) ? mix(cuff, at(id + 4), track(id + 4)) : cuff
    // 直指镜头时肘腕在屏幕上重合。优先参考食指方向，保留袖口宽度和最短投影。
    const projected = Math.hypot(wrist.x - measured.x, wrist.y - measured.y)
    const minLength = size * (0.05 + 0.11 * reach)
    const finger = valid(id + 8) ? at(id + 8) : undefined
    const toward =
      finger && Math.hypot(finger.x - wrist.x, finger.y - wrist.y) > 0.05 * size
        ? axis(wrist, finger)
        : { x: -down.x, y: -down.y }
    const elbow =
      projected >= minLength
        ? measured
        : move(wrist, projected < minLength * 0.3 ? toward : axis(measured, wrist), -minLength)
    const normal = (a: Point, b: Point) => {
      const n = axis(a, b)
      return { x: n.y, y: -n.x }
    }
    const up = normal(shoulder, elbow),
      fore = normal(elbow, wrist)
    const joint =
      Math.hypot(up.x + fore.x, up.y + fore.y) < 0.4
        ? up
        : axis({ x: 0, y: 0 }, { x: up.x + fore.x, y: up.y + fore.y })
    function sleeve(y: number, a: number, b: number, c: Point, n: Point, w: number): Row {
      return {
        src: [
          { x: side < 0 ? a : 576 - b, y },
          { x: side < 0 ? b : 576 - a, y },
        ],
        dst: [move(c, n, -size * w), move(c, n, size * w)],
      }
    }
    // 深弯肘时两段袖筒的截面分开旋转，避免共用一条截面导致纹理翻折。
    const bend = Math.min(1, Math.max(0, (0.55 - up.x * fore.x - up.y * fore.y) * 1.45))
    const split = Math.max(bend, reach)
    const radius = 0.17 + 0.012 * bend + 0.035 * forward + 0.015 * reach
    const mid = sleeve(370 - 20 * split, 19, 119, elbow, mix(joint, up, split), radius)
    const root = sleeve(
      370 + 53 * split,
      19,
      119 - 2 * split,
      elbow,
      mix(joint, fore, split),
      radius,
    )
    const gusset: MeshTriangle[] = []
    // 只在转弯外侧展开弧形布片，内侧在肘窝收拢，避免前臂盖一个半圆在上臂上。
    const start = axis(elbow, mid.dst[1]),
      end = axis(elbow, root.dst[1])
    const turn = Math.atan2(
      start.x * end.y - start.y * end.x,
      start.x * end.x + start.y * end.y,
    )
    if (Math.abs(turn) > 0.015) {
      const outerIndex = turn > 0 ? 1 : 0
      const inside = 1 - outerIndex
      const dir = turn > 0 ? 1 : -1
      const fold = root.dst[inside]
      const alongFore = axis(elbow, wrist)
      const tex = (v: Point) => {
        const u = ((v.x - elbow.x) * fore.x + (v.y - elbow.y) * fore.y) / (size * radius)
        const h =
          ((v.x - elbow.x) * alongFore.x + (v.y - elbow.y) * alongFore.y) / (size * radius)
        return { x: (side < 0 ? 68 : 508) + u * 45, y: 370 + 53 * split + h * 65 }
      }

      const srcFold = root.src[inside]

      const steps = Math.ceil(Math.abs(turn) / 0.24)
      let previous = mid.dst[outerIndex]
      let lastUV = tex(previous)
      for (let step = 1; step <= steps; step++) {
        const t = step / steps
        const theta = Math.atan2(start.y, start.x) + t * turn
        const next =
          step === steps
            ? root.dst[outerIndex]
            : move(
                elbow,
                { x: Math.cos(theta), y: Math.sin(theta) },
                dir * size * radius * (1 - 0.26 * bend * Math.sin(Math.PI * t) ** 2),
              )
        const uv = step === steps ? root.src[outerIndex] : tex(next)
        gusset.push({ source: [srcFold, lastUV, uv], destination: [fold, previous, next] })
        previous = next
        lastUV = uv
      }
    }
    function cap(index: number, x: number, outer: Point): Row {
      const seam = rows[index]
      const edge = side < 0 ? 0 : 1
      const src = { x: side < 0 ? x : 576 - x, y: seam.src[edge].y }
      return side < 0
        ? { src: [src, seam.src[edge]], dst: [outer, seam.dst[edge]] }
        : { src: [seam.src[edge], src], dst: [seam.dst[edge], outer] }
    }
    const tip = move(shoulder, down, -size * 0.08)
    const outside = (t: number, width: number) =>
      move(mix(tip, elbow, t), up, side * size * width)
    const armhole = move(mix(shoulder, elbow, 0.68), up, -side * size * 0.16)
    // 抬臂时腋下随动，但限制其对领口及胸腹的拉扯。
    const edge = side < 0 ? 0 : 1
    for (const k of [2, 3, 4]) {
      const a = rows[k].dst[edge]
      const target = move(
        a,
        across,
        Math.max(-size * 0.12, Math.min(size * 0.12, armhole.x - a.x)),
      )
      target.y += Math.min(0, Math.max(-size * 0.2, armhole.y - rows[4].dst[edge].y))
      rows[k].dst[edge] = mix(a, target, [0, 0, 0.16, 0.55, 0.83][k])
    }
    // 相对肩线估计外展角，平滑过渡到抬臂版型。手腕单独弯曲不抬起肩缝。
    const arm = axis(at(id), elbow)
    const angle = Math.atan2(
      Math.max(0.001, side * (arm.x * across.x + arm.y * across.y)),
      arm.x * down.x + arm.y * down.y,
    )
    const smooth = (x: number) => {
      const t = Math.min(1, Math.max(0, x))
      return t * t * (3 - 2 * t)
    }
    const lift = smooth((angle - 0.32) / 1.32)
    const high = smooth((angle - 1.45) / 1.25)
    const local = (x: number, y: number) =>
      move(move(top, across, side * x * size), down, y * size)
    const raised = [
      local(0.51 - 0.12 * high, -0.328 - 0.04 * high),
      local(0.5 - 0.14 * high, -0.197 - 0.02 * high),
      local(0.53 - 0.055 * high, -0.055 - 0.1 * high),
      local(0.57 + 0.04 * high, 0.105 - 0.13 * high),
      local(0.63 + 0.08 * high, 0.235 - 0.135 * high),
    ]
    for (let i = 0; i < raised.length; i++)
      rows[i].dst[edge] = mix(rows[i].dst[edge], raised[i], lift)
    const underarm = rows[4].dst[edge]
    rows[5].dst[edge] = mix(underarm, rows[6].dst[edge], 0.25)
    const rim = (t: number, width: number) =>
      move(mix(at(id), elbow, t), normal(at(id), elbow), side * size * width)
    const outer = [
      move(rows[0].dst[edge], across, side * 0.055 * size),
      move(rows[1].dst[edge], across, side * 0.055 * size),
      outside(0.31, 0.198),
      outside(0.61, 0.194),
      outside(0.82, 0.175),
    ]
    const lifted = [
      rim(0.04, 0.2),
      mix(local(0.57, -0.188), move(rim(0.11, 0.19), down, -0.067 * size), high),
      rim(0.33, 0.19),
      rim(0.63, 0.18),
      rim(0.83, 0.173),
    ]
    const caps = outer.map((p, i) => cap(i, [55, 65, 38, 26, 22][i], mix(p, lifted[i], lift)))
    // 肘部向胸前移动时，袖筒从腋下接缝逐渐分离，避免被衣身裁掉。
    const inward =
      (side * ((at(id).x - elbow.x) * across.x + (at(id).y - elbow.y) * across.y)) / size
    const cross = Math.max(
      smooth(inward / 0.26),
      forward,
      Math.min(1, forward * 2) * bend * 0.92,
    )
    const frontNormal = normal(at(id), elbow)
    const widths = [0, 0, 0.21, 0.213, 0.2]
    const along = [0, 0.07, 0.29, 0.56, 0.82]
    const front = caps.map((row, i): Row => {
      if (i <= 1) return row
      const c = mix(at(id), elbow, along[i])
      const n = i === 2 ? mix(across, frontNormal, 0.68) : frontNormal
      const blend = (sign: number, index: number) =>
        mix(row.dst[index], move(c, n, sign * size * widths[i]), cross)
      return { src: row.src, dst: [blend(-1, 0), blend(1, 1)] }
    })
    const topSleeve = strip([...front, mid])
    const bottomSleeve = [
      ...gusset,
      ...strip([
        root,
        sleeve(490, 15, 111, mix(elbow, wrist, 0.34), fore, 0.176 + 0.055 * reach),
        sleeve(635, 14, 93, mix(elbow, wrist, 0.84), fore, 0.134 + 0.065 * reach),
        sleeve(716, 18, 90, wrist, fore, 0.102 + 0.056 * reach),
      ]),
    ]
    upper.push(...topSleeve)
    lower.push(...bottomSleeve)

    arms.push({
      id,
      depth: depth(id + 2) * 0.4 + depth(id + 4) * 0.6,
      upper: topSleeve,
      lower: bottomSleeve,
      elbow,
      wrist,
      shoulder: at(id),
      cross,
    })
  }
  // MediaPipe 的 z 越小越靠近镜头，远侧前臂先绘制。
  arms.sort((a, b) => b.depth - a.depth)
  const panels = ([0, 1] as const).map((edge) =>
    strip(
      rows.map((r, i): Row => {
        const inner = centerRows[i]
        const pair = (a: Point, b: Point): [Point, Point] => (edge === 0 ? [a, b] : [b, a])
        return {
          src: pair(r.src[edge], inner.src[edge]),
          dst: pair(r.dst[edge], inner.dst[edge]),
        }
      }),
    ),
  )
  return { body: [...panels[0], ...strip(centerRows), ...panels[1]], upper, lower, arms }
}
