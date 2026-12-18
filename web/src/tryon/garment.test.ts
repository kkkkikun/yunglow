import { describe, expect, it, vi } from 'vitest'
import {
  affineTransformFromTriangles,
  appearanceFromSelection,
  buildGarmentGeometry,
  drawGarment,
  type PoseFrame,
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

  it('rejects low-confidence shoulders and hips so stale clothes are not shown', () => {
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
        index === 23 ? { ...point, visibility: 0 } : point,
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
