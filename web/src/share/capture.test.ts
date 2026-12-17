import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SnapshotRef } from '../CameraPreview'
import { drawGarment } from '../tryon/garment'
import { captureTryOn, requestSnapshot, visibleFrame } from './capture'

vi.mock('../tryon/garment', () => ({
  createKnitTexture: vi.fn(),
  drawGarment: vi.fn(),
}))

const frame = { width: 640, height: 480, timestamp: 1, mirrored: true, landmarks: [] }
const video = {
  videoWidth: 640,
  videoHeight: 480,
  clientWidth: 300,
  clientHeight: 400,
  readyState: 4,
} as HTMLVideoElement
const appearance = { color: '#305a83', craft: 'none' } as const

function canvasFixture(alpha: number) {
  const ctx = {
    getImageData: vi.fn(() => ({ data: new Uint8ClampedArray([255, 0, 0, alpha]) })),
    putImageData: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    drawImage: vi.fn(),
    globalCompositeOperation: 'source-over',
  }
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ctx,
    toBlob: vi.fn((done: BlobCallback) => done(new Blob(['sample'], { type: 'image/png' }))),
  }
  vi.stubGlobal('document', { createElement: () => canvas })
  return { canvas, ctx }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  vi.useRealTimers()
})

describe('按需取试穿合成帧', () => {
  it('手机和门店居中裁切，不导出取景框以外的画面', () => {
    expect(visibleFrame(640, 480, 300, 400)).toEqual({ x: 140, y: 0, width: 360, height: 480 })
    expect(visibleFrame(640, 480, 800, 500)).toEqual({ x: 0, y: 40, width: 640, height: 400 })
    expect(() => visibleFrame(640, 480, 0, 0)).toThrow()
  })

  it('只消费下一帧，按同一裁切范围将镜像相机画面放在衣片下层，再清空画布', async () => {
    const { canvas, ctx } = canvasFixture(255)
    vi.mocked(drawGarment).mockReturnValue(true)
    const ref: SnapshotRef = { current: null }
    const promise = requestSnapshot(ref, appearance, new AbortController().signal)
    expect(ctx.drawImage).not.toHaveBeenCalled()
    ref.current?.(frame, video)
    expect(ref.current).toBeNull()
    await expect(promise).resolves.toHaveProperty('type', 'image/png')
    expect(ctx.getImageData).toHaveBeenCalledWith(140, 0, 360, 480)
    expect(ctx.globalCompositeOperation).toBe('destination-over')
    expect(ctx.translate).toHaveBeenCalledWith(360, 0)
    expect(ctx.scale).toHaveBeenCalledWith(-1, 1)
    expect(ctx.drawImage).toHaveBeenCalledWith(video, 140, 0, 360, 480, 0, 0, 360, 480)
    expect(canvas.toBlob).toHaveBeenCalledTimes(1)
    expect([canvas.width, canvas.height]).toEqual([0, 0])
  })

  it.each([false, true])('无衣片或衣片完全在框外时不读取相机，不编码：%s', async (drawn) => {
    const { canvas, ctx } = canvasFixture(0)
    vi.mocked(drawGarment).mockReturnValue(drawn)
    await expect(captureTryOn(frame, video, appearance)).rejects.toThrow()
    expect(ctx.drawImage).not.toHaveBeenCalled()
    expect(canvas.toBlob).not.toHaveBeenCalled()
    expect([canvas.width, canvas.height]).toEqual([0, 0])
  })

  it('取消和等帧超时都撤销取帧，后续用户不会触发上次点击', async () => {
    vi.useFakeTimers()
    const ref: SnapshotRef = { current: null }
    const controller = new AbortController()
    const cancelled = requestSnapshot(ref, appearance, controller.signal)
    controller.abort()
    await expect(cancelled).rejects.toThrow()
    expect(ref.current).toBeNull()
    const stalled = requestSnapshot(ref, appearance, new AbortController().signal)
    vi.advanceTimersByTime(1000)
    await expect(stalled).rejects.toThrow()
    expect(ref.current).toBeNull()
    expect(drawGarment).not.toHaveBeenCalled()
  })
})
