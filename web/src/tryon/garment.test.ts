import { fitPullover, sampleTexture } from './pullover'
import { describe, expect, it, vi } from 'vitest'
import {
  affineTransformFromTriangles,
  appearanceFromSelection,
  buildGarmentGeometry,
  drawGarment,
  type PoseFrame,
  type Point,
  type PoseLandmark,
} from './garment'

function makeFrame(): PoseFrame {
  const landmarks: PoseLandmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5 }))
  landmarks[11] = { x: 0.38, y: 0.28, visibility: 0.95 }
  landmarks[12] = { x: 0.62, y: 0.28, visibility: 0.95 }
  landmarks[13] = { x: 0.31, y: 0.43, visibility: 0.9 }
  landmarks[14] = { x: 0.69, y: 0.43, visibility: 0.9 }
  landmarks[15] = { x: 0.27, y: 0.61, visibility: 0.9 }
  landmarks[16] = { x: 0.73, y: 0.61, visibility: 0.9 }
  landmarks[23] = { x: 0.43, y: 0.66, visibility: 0.95 }
  landmarks[24] = { x: 0.57, y: 0.66, visibility: 0.95 }
  return { timestamp: 1, width: 640, height: 480, mirrored: true, landmarks }
}

function makeContext() {
  const context = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    transform: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    clip: vi.fn(),
    stroke: vi.fn(),
    drawImage: vi.fn(),
    fill: vi.fn(),
    bezierCurveTo: vi.fn(),
    ellipse: vi.fn(),
    rotate: vi.fn(),
    fillRect: vi.fn(),
    strokeText: vi.fn(),
    fillText: vi.fn(),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    lineCap: 'butt',
    globalCompositeOperation: 'source-over',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    font: '',
  }
  return context as unknown as CanvasRenderingContext2D & typeof context
}

const testTexture = () => ({ width: 256, height: 384 }) as HTMLCanvasElement

describe('garment geometry', () => {
  it('maps the design selection into the try-on garment appearance', () => {
    expect(
      appearanceFromSelection({
        sku: { swatch_hex: '#987654', texture_url: '/test-assets/front.png' },
        craft: { craft_id: 'test-leaf', overlay_url: '/test-assets/leaf.png' },
      }),
    ).toEqual({
      color: '#987654',
      craft: 'leaf',
      textureUrl: '/test-assets/front.png',
      overlayUrl: '/test-assets/leaf.png',
    })
    expect(appearanceFromSelection({ sku: {}, craft: null })).toMatchObject({
      color: '#a8a18d',
      craft: 'none',
    })
  })

  it('builds torso and sleeve triangles from pose landmarks', () => {
    const geometry = buildGarmentGeometry(makeFrame())

    expect(geometry).toBeDefined()
    expect(geometry?.body).toHaveLength(4)
    expect(geometry?.sleeves).toHaveLength(4)
    expect(geometry?.triangles).toHaveLength(16)
    expect(geometry?.triangles.every((triangle) => triangle.source.length === 3)).toBe(true)
    expect(geometry?.triangles.every((triangle) => triangle.destination.length === 3)).toBe(
      true,
    )
  })

  it('rejects low-confidence shoulders so stale clothes are not shown', () => {
    const source = makeFrame()
    const frame = {
      ...source,
      landmarks: source.landmarks.map((point, index) =>
        index === 11 ? { ...point, visibility: 0.1 } : point,
      ),
    }
    expect(buildGarmentGeometry(frame)).toBeUndefined()

    const context = makeContext()
    expect(
      drawGarment(context, frame, { color: '#9a8b70', craft: 'none' }, testTexture()),
    ).toBe(false)
    expect(context.clearRect).toHaveBeenCalledWith(0, 0, frame.width, frame.height)
    expect(context.drawImage).not.toHaveBeenCalled()
  })
})

describe('triangle texture mapping', () => {
  it('maps each source triangle onto its corresponding pose triangle', () => {
    const source = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 0, y: 10 },
    ] as const
    const destination = [
      { x: 2, y: 3 },
      { x: 22, y: 3 },
      { x: 2, y: 23 },
    ] as const
    const transform = affineTransformFromTriangles(source, destination)

    expect(transform).toBeDefined()
    if (!transform) return
    const mapped = source.map(({ x, y }) => ({
      x: transform.a * x + transform.c * y + transform.e,
      y: transform.b * x + transform.d * y + transform.f,
    }))
    expect(mapped).toEqual(destination)
  })

  it('rejects degenerate source triangles', () => {
    expect(
      affineTransformFromTriangles(
        [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
          { x: 2, y: 2 },
        ],
        [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 0, y: 1 },
        ],
      ),
    ).toBeUndefined()
  })

  it('clips and transforms a local texture for each torso and sleeve triangle', () => {
    const context = makeContext()
    const frame = makeFrame()
    const geometry = buildGarmentGeometry(frame)
    expect(geometry).toBeDefined()

    expect(
      drawGarment(context, frame, { color: '#b88d66', craft: 'leaf' }, testTexture()),
    ).toBe(true)
    expect(context.transform).toHaveBeenCalledTimes(geometry?.triangles.length ?? 0)
    expect(context.drawImage).toHaveBeenCalledTimes(geometry?.triangles.length ?? 0)
    expect(context.translate).toHaveBeenCalledWith(frame.width, 0)
    expect(context.scale).toHaveBeenCalledWith(-1, 1)
    expect(context.bezierCurveTo).toHaveBeenCalledTimes(4)
  })

  it('draws the texture image selected by the active SKU', () => {
    class MockImage {
      complete = true
      naturalWidth = 1024
      naturalHeight = 768
      src = ''
    }
    vi.stubGlobal('Image', MockImage)
    const context = makeContext()
    const frame = makeFrame()
    const geometry = buildGarmentGeometry(frame)

    try {
      expect(
        drawGarment(
          context,
          frame,
          { color: '#b88d66', craft: 'none', textureUrl: '/test-assets/current-sku.png' },
          testTexture(),
        ),
      ).toBe(true)
      expect(context.drawImage).toHaveBeenCalledTimes(geometry?.triangles.length ?? 0)
      expect(context.drawImage.mock.calls.every(([image]) => image instanceof MockImage)).toBe(
        true,
      )
      expect((context.drawImage.mock.calls[0]?.[0] as MockImage).src).toBe(
        '/test-assets/current-sku.png',
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('clears the prior mapped texture when pose confidence is lost', () => {
    const context = makeContext()
    const source = makeFrame()
    const frame = {
      ...source,
      landmarks: source.landmarks.map((point, index) =>
        index === 12 ? { ...point, visibility: 0 } : point,
      ),
    }

    expect(
      drawGarment(context, frame, { color: '#b88d66', craft: 'none' }, testTexture()),
    ).toBe(false)
    expect(context.clearRect).toHaveBeenCalledWith(0, 0, frame.width, frame.height)
    expect(context.drawImage).not.toHaveBeenCalled()
  })

  it('anchors embroidery beside the left chest and supports text and image layers', () => {
    const geometry = buildGarmentGeometry(makeFrame())
    expect(geometry?.leftChest.x).toBeLessThan(geometry?.motif.x ?? 0)
    expect(geometry?.shoulderSpan).toBeGreaterThan(0)
    const context = makeContext()
    const image = {} as CanvasImageSource
    expect(
      drawGarment(
        context,
        makeFrame(),
        {
          color: '#b88d66',
          craft: 'none',
          overlayImage: image,
          embroideryText: '暖绒',
        },
        testTexture(),
      ),
    ).toBe(true)
    expect(context.drawImage).toHaveBeenCalledWith(
      image,
      expect.any(Number),
      expect.any(Number),
      expect.any(Number),
      expect.any(Number),
    )
    expect(context.fillText).toHaveBeenCalledWith('暖绒', 0, 0)
    expect(context.ellipse).toHaveBeenCalled()
    expect(context.globalCompositeOperation).toBe('source-over')
  })
})

describe('隔离圆领样衣', () => {
  it('双侧腰围超出肩线，下摆盖过髋点，前置镜头左右互换仍保持覆盖', () => {
    for (const reversed of [false, true]) {
      const f = makeFrame()
      const frame = {
        ...f,
        landmarks: f.landmarks.map((p) => ({ ...p, x: reversed ? 1 - p.x : p.x })),
      }
      const { body, upper, lower } = fitPullover(
        frame,
        153.6,
        buildGarmentGeometry(frame)!.hips,
      )
      const hem = [
        body[14].destination[2],
        body.at(-1)!.destination[1],
        body[15].destination[2],
      ]
      expect(hem[2].x).toBeLessThan(0.38 * f.width)
      expect(hem[1].x).toBeGreaterThan(0.62 * f.width)
      expect(hem[2].y).toBeGreaterThan(0.66 * f.height)
      expect(upper[8].destination[2]).toEqual(lower[0].destination[1])
      expect(upper[9].destination[2]).toEqual(lower[0].destination[0])
    }
  })
  it('不把样衣强加给其他 SKU，缺少 Mask 时回退', () => {
    const load = vi.fn(() => undefined)
    expect(sampleTexture('another', load)).toBeUndefined()
    expect(load).not.toHaveBeenCalled()
    expect(sampleTexture('test-crewneck-blue-m', load)).toBeUndefined()
    expect(load).toHaveBeenCalledWith('/test-assets/fit/M01-A-C14-S.png')
  })
  it('镜像画面单独反转文字，文字保持可读', () => {
    const ctx = makeContext()
    drawGarment(
      ctx,
      makeFrame(),
      { color: '#aaa', craft: 'none', embroideryText: 'ABC' },
      testTexture(),
    )
    expect(ctx.scale).toHaveBeenCalledTimes(2)
  })
})

describe('坐姿半身取景', () => {
  it('只露双肩时保持衣片，缺失髋点和低置信度髋点结果一致', () => {
    const f = makeFrame()
    const seated = { ...f, landmarks: f.landmarks.slice(0, 13) }
    const g = buildGarmentGeometry(seated)!
    expect(g.hips[0].y).toBeGreaterThan(f.height * 0.6)
    const hidden = {
      ...f,
      landmarks: f.landmarks.map((p, i) => (i >= 23 ? { ...p, visibility: 0, y: 3 } : p)),
    }
    expect(buildGarmentGeometry(hidden)?.hips).toEqual(g.hips)
    const mesh = fitPullover(seated, g.shoulderSpan, g.hips)
    expect(
      [...mesh.body, ...mesh.upper, ...mesh.lower].every((t) =>
        t.destination.every((p) => Number.isFinite(p.x + p.y)),
      ),
    ).toBe(true)
    expect(mesh.body[1].destination[2]).toEqual(mesh.upper[0].destination[2])
    expect(mesh.body[32].destination[2]).toEqual(mesh.upper[11].destination[2])
  })
  it('髋点跨过画面下边界时衣长连续，双肩离开时清屏', () => {
    const f = makeFrame()
    const at = (y: number) =>
      buildGarmentGeometry({
        ...f,
        landmarks: f.landmarks.map((p, i) => (i === 23 || i === 24 ? { ...p, y } : p)),
      })!
    expect(Math.abs(at(0.999).hips[0].y - at(1.001).hips[0].y)).toBeLessThan(1)
    expect(buildGarmentGeometry({ ...f, landmarks: [] })).toBeUndefined()
  })
})

it('坐姿单臂从下垂到过肩，袖窿两侧共用边界，领口不被拉动', () => {
  const f = makeFrame()
  let collar: Point | undefined
  let last: Point | undefined
  for (let deg = 0; deg <= 160; deg += 5) {
    const angle = (deg * Math.PI) / 180
    const landmarks = f.landmarks.slice(0, 17)
    landmarks[13] = { x: 0.38 - 0.18 * Math.sin(angle), y: 0.28 + 0.24 * Math.cos(angle) }
    const frame = { ...f, landmarks }
    const g = buildGarmentGeometry(frame)!
    const { body, upper } = fitPullover(frame, g.shoulderSpan, g.hips)
    const neck = body[16].destination[0]
    collar ??= neck
    expect(neck).toEqual(collar)
    for (let k = 0; k < 4; k++) {
      expect(body[k * 2 + 1].destination[2]).toEqual(upper[k * 2].destination[2])
      expect(body[32 + k * 2].destination[2]).toEqual(upper[11 + k * 2].destination[2])
    }
    const pit = upper[6].destination[2]
    if (last)
      expect(Math.hypot(pit.x - last.x, pit.y - last.y)).toBeLessThan(g.shoulderSpan * 0.1)
    last = pit
  }
})

describe('身前袖子遮挡', () => {
  it('交叉时按深度绘制，两侧肘部向内时袖子脱离躯干边界', () => {
    const f = makeFrame()
    for (const dir of [-1, 1]) {
      const landmarks = [...f.landmarks]
      landmarks[13] = { x: 0.46, y: 0.49, z: 0.1 * dir }
      landmarks[14] = { x: 0.54, y: 0.49, z: -0.1 * dir }
      landmarks[15] = { x: 0.62, y: 0.39, z: 0.2 * dir }
      landmarks[16] = { x: 0.38, y: 0.39, z: -0.2 * dir }
      const frame = { ...f, landmarks }
      const g = buildGarmentGeometry(frame)!
      const { arms } = fitPullover(frame, g.shoulderSpan, g.hips)
      expect(arms[1].id).toBe(dir > 0 ? 12 : 11)
      expect(arms.every((a) => a.cross > 0.9)).toBe(true)
    }
  })
  it('手肘出画时仍跟随可见的手腕', () => {
    const f = makeFrame()
    const landmarks = [...f.landmarks]
    landmarks[13] = { x: 0, y: 1.2, visibility: 0 }
    landmarks[15] = { x: 0.625, y: 0.375, visibility: 0.95 }
    const frame = { ...f, landmarks }
    const g = buildGarmentGeometry(frame)!
    const { arms } = fitPullover(frame, g.shoulderSpan, g.hips)
    expect(arms.find((a) => a.id === 11)?.wrist).toEqual({ x: 400, y: 180 })
  })
  it('回退纹理先画胸前字样再画长袖，不擦除原有衣片', () => {
    const ctx = makeContext()
    drawGarment(
      ctx,
      makeFrame(),
      { color: '#999', craft: 'none', embroideryText: 'A' },
      testTexture(),
    )
    const draws = vi.mocked(ctx.drawImage).mock.invocationCallOrder
    const text = vi.mocked(ctx.fillText).mock.invocationCallOrder[0]
    expect(draws[7]).toBeLessThan(text)
    expect(draws[8]).toBeGreaterThan(text)
  })
})

describe('朝镜头前伸', () => {
  function arm(z: number, overlap = false) {
    const f = makeFrame()
    const landmarks = [...f.landmarks]
    landmarks[11] = { ...landmarks[11], z: 0 }
    landmarks[13] = { x: 0.26, y: 0.55, z: z * 0.5, visibility: 0.9 }
    landmarks[15] = { x: overlap ? 0.26 : 0.43, y: overlap ? 0.55 : 0.14, z, visibility: 0.61 }
    const frame = { ...f, landmarks }
    const g = buildGarmentGeometry(frame)!
    return fitPullover(frame, g.shoulderSpan, g.hips).arms.find((a) => a.id === 11)!
  }
  it('腕点可见时袖口贴着腕点，前伸时按相对深度加宽', () => {
    const width = (a: ReturnType<typeof arm>) => {
      const [l, r] = a.lower.at(-1)!.destination.slice(1)
      return Math.hypot(l.x - r.x, l.y - r.y)
    }
    const near = arm(-0.55)
    expect(near.wrist.x).toBeCloseTo(0.43 * 640, 6)
    expect(near.wrist.y).toBeCloseTo(0.14 * 480, 6)
    expect(width(near)).toBeGreaterThan(width(arm(0)) * 1.25)
    expect(near.lower.length).toBeGreaterThan(6)
  })
  it('肘腕重合时袖筒不塌缩', () => {
    const a = arm(-0.55, true)
    expect(Math.hypot(a.elbow.x - a.wrist.x, a.elbow.y - a.wrist.y)).toBeGreaterThan(15)
    for (const triangle of a.lower) {
      expect(affineTransformFromTriangles(triangle.source, triangle.destination)).toBeDefined()
      const [p, q, r] = triangle.destination
      expect(Math.abs((q.x - p.x) * (r.y - p.y) - (r.x - p.x) * (q.y - p.y))).toBeGreaterThan(
        0.01,
      )
    }
  })
})

it('深弯肘的外弧从上臂边缘连续接到前臂，左右镜像都不另加圆头', () => {
  for (const flip of [false, true]) {
    const f = makeFrame()
    const landmarks = [...f.landmarks]
    landmarks[13] = { x: 0.21, y: 0.54, z: -0.15 }
    landmarks[15] = { x: 0.36, y: 0.14, z: -0.39 }
    const frame = { ...f, landmarks: landmarks.map((p) => ({ ...p, x: flip ? 1 - p.x : p.x })) }
    const g = buildGarmentGeometry(frame)!
    const arm = fitPullover(frame, g.shoulderSpan, g.hips).arms.find((a) => a.id === 11)!
    const arc = arm.lower.slice(0, -6)
    expect(arc.length).toBeGreaterThan(3)
    const upperEnd = arm.upper.at(-1)!.destination.slice(1)
    expect(upperEnd).toContainEqual(arc[0].destination[1])
    const root = arm.lower[arc.length].destination.slice(0, 2)
    expect(root).toContainEqual(arc.at(-1)!.destination[2])
    for (let i = 1; i < arc.length; i++) {
      expect(arc[i].destination[1]).toEqual(arc[i - 1].destination[2])
      expect(arc[i].source[1]).toEqual(arc[i - 1].source[2])
    }
  }
})
