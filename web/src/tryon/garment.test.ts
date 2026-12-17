import { describe, expect, it, vi } from 'vitest'
import { buildGarmentGeometry, drawGarment, type PoseFrame, type PoseLandmark } from './garment'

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
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    clip: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(function (this: { fillStyle: string }) {
      return this.fillStyle
    }),
    bezierCurveTo: vi.fn(),
  }
  return context as unknown as CanvasRenderingContext2D & typeof context
}

describe('garment geometry', () => {
  it('maps torso and sleeves from shoulder, elbow, wrist, and hip landmarks', () => {
    const geometry = buildGarmentGeometry(makeFrame())

    expect(geometry).toBeDefined()
    expect(geometry?.body).toHaveLength(4)
    expect(geometry?.sleeves).toHaveLength(4)
    expect(geometry?.body[0].x).toBeLessThan(geometry?.body[1].x ?? 0)
    expect(geometry?.motif.y).toBeGreaterThan(200)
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
    expect(drawGarment(context, frame, { color: '#9a8b70', craft: 'none' })).toBe(false)
    expect(context.clearRect).toHaveBeenCalledWith(0, 0, frame.width, frame.height)
  })
})

describe('garment drawing', () => {
  it('uses the selected color and optional craft overlay on the mirrored canvas', () => {
    const context = makeContext()
    const frame = makeFrame()
    const result = drawGarment(context, frame, { color: '#b88d66', craft: 'leaf' })

    expect(result).toBe(true)
    expect(context.translate).toHaveBeenCalledWith(frame.width, 0)
    expect(context.scale).toHaveBeenCalledWith(-1, 1)
    expect(context.fill).toHaveBeenCalled()
    expect(context.fill.mock.results.map((result) => result.value)).toContain('#b88d66')
    expect(context.bezierCurveTo).toHaveBeenCalledTimes(2)
    expect(context.restore).toHaveBeenCalled()
  })

  it('uses a new color when the selection changes', () => {
    const context = makeContext()
    const frame = makeFrame()

    drawGarment(context, frame, { color: '#b88d66', craft: 'none' })
    drawGarment(context, frame, { color: '#8e9d83', craft: 'none' })

    expect(context.fill.mock.results.map((result) => result.value)).toContain('#b88d66')
    expect(context.fill.mock.results.map((result) => result.value)).toContain('#8e9d83')
  })

  it('clears the previous frame when the pose is lost', () => {
    const context = makeContext()
    const source = makeFrame()
    const frame = {
      ...source,
      landmarks: source.landmarks.map((point, index) =>
        index === 23 ? { ...point, visibility: 0 } : point,
      ),
    }

    expect(drawGarment(context, frame, { color: '#b88d66', craft: 'none' })).toBe(false)
    expect(context.fill).not.toHaveBeenCalled()
  })
})
