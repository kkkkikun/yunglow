import { afterEach, describe, expect, it, vi } from 'vitest'
import { canSharePoster, renderPoster, sharePoster, type PosterInput } from './poster'

function png() {
  return new Blob(['synthetic'], { type: 'image/png' })
}

function sample(): PosterInput {
  return {
    frame: png(),
    productPhoto: png(),
    productName: '试衣款',
    colorName: '米白色',
    craftName: '测试刺绣',
    brandLabel: 'Yunglow',
    testMaterial: true,
  }
}

function harness() {
  const close = vi.fn()
  const ctx = {
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    fillText: vi.fn(),
    measureText: (text: string) => ({ width: text.length * 30 }),
  }
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => ctx),
    toBlob: vi.fn((cb: BlobCallback, mime: string) =>
      cb(new Blob(['encoded'], { type: mime })),
    ),
  }
  const runtime = {
    canvas: vi.fn(() => canvas as unknown as HTMLCanvasElement),
    decode: vi.fn(async (blob: Blob) => ({
      source: blob as unknown as CanvasImageSource,
      width: 64,
      height: 32,
      close,
    })),
  }
  return { runtime, ctx, canvas, close }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('local PNG composition', () => {
  it('uses only provided Blobs and includes source labels on the actual canvas', async () => {
    const input = sample()
    const { runtime, ctx, canvas, close } = harness()
    const network = vi.fn(() => {
      throw new Error('network must not be used')
    })
    vi.stubGlobal('fetch', network)
    const file = await renderPoster(input, runtime)
    expect(file).toMatchObject({ name: 'yunglow-tryon.png', type: 'image/png', size: 7 })
    expect(runtime.decode.mock.calls).toEqual([[input.frame], [input.productPhoto]])
    expect(ctx.drawImage).toHaveBeenCalledTimes(2)
    expect(ctx.fillRect).toHaveBeenNthCalledWith(1, 0, 0, 1080, 1440)
    expect(ctx.fillText.mock.calls.map((call) => call[0])).toEqual([
      'Yunglow',
      '本地试穿效果 · 非合身预测',
      '商品测试图',
      '试衣款',
      '颜色：米白色',
      '工艺：测试刺绣',
      '隔离测试素材 · 不代表企业授权商品',
    ])
    expect(network).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledTimes(2)
    expect(canvas).toMatchObject({ width: 0, height: 0 })
  })

  it('retains full frame proportions and excludes a missing product image', async () => {
    const input = {
      ...sample(),
      productPhoto: undefined,
      testMaterial: false,
      productName: '羊绒衫'.repeat(50),
    }
    const { runtime, ctx } = harness()
    await renderPoster(input, runtime)
    expect(ctx.drawImage).toHaveBeenCalledExactlyOnceWith(expect.any(Object), 64, 390, 952, 476)
    expect(ctx.fillText.mock.calls.map((call) => call[0])).toContain(
      '本地生成 · 原始画面未上传',
    )
    const product = ctx.fillText.mock.calls[2][0] as string
    expect(product.endsWith('…')).toBe(true)
    expect(ctx.measureText(product).width).toBeLessThanOrEqual(952)
  })

  it('renders custom embroidery text in the generated poster', async () => {
    const input = { ...sample(), embroideryText: '暖绒' }
    const { runtime, ctx } = harness()
    await renderPoster(input, runtime)
    expect(ctx.fillText.mock.calls.map((call) => call[0])).toContain('刺绣文字：暖绒')
  })

  it('rejects SVG, empty blobs and invalid dimensions before drawing', async () => {
    const { runtime, close } = harness()
    await expect(
      renderPoster(
        { ...sample(), frame: new Blob(['<svg/>'], { type: 'image/svg+xml' }) },
        runtime,
      ),
    ).rejects.toThrow()
    await expect(
      renderPoster({ ...sample(), frame: new Blob([], { type: 'image/png' }) }, runtime),
    ).rejects.toThrow()
    expect(runtime.decode).not.toHaveBeenCalled()
    runtime.decode.mockResolvedValueOnce({
      source: {} as CanvasImageSource,
      width: 100_000,
      height: 100_000,
      close,
    })
    await expect(renderPoster(sample(), runtime)).rejects.toThrow('分辨率')
    expect(runtime.canvas).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('releases the frame if the optional second image cannot decode', async () => {
    const { runtime, close } = harness()
    runtime.decode.mockImplementationOnce(async () => ({
      source: {} as CanvasImageSource,
      width: 32,
      height: 32,
      close,
    }))
    runtime.decode.mockRejectedValueOnce(new Error('invalid local image'))
    await expect(renderPoster(sample(), runtime)).rejects.toThrow('invalid local image')
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('releases a frame whose decode finishes after the selection is cleared', async () => {
    const { runtime, close } = harness()
    const controller = new AbortController()
    runtime.decode.mockImplementationOnce(async () => {
      await Promise.resolve()
      controller.abort()
      return { source: {} as CanvasImageSource, width: 32, height: 32, close }
    })
    await expect(renderPoster(sample(), runtime, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(runtime.decode).toHaveBeenCalledTimes(1)
    expect(runtime.canvas).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('cleans decoded images and canvas when PNG encoding fails', async () => {
    const { runtime, canvas, close } = harness()
    canvas.toBlob.mockImplementationOnce((cb) => cb(null))
    await expect(renderPoster(sample(), runtime)).rejects.toThrow('PNG')
    expect(close).toHaveBeenCalledTimes(2)
    expect(canvas).toMatchObject({ width: 0, height: 0 })
  })
})

describe('explicit native file sharing', () => {
  const file = new File([png()], 'yunglow-tryon.png', { type: 'image/png' })

  it('checks file support and shares only the generated file', async () => {
    const canShare = vi.fn(() => true)
    const share = vi.fn(async () => {})
    expect(canSharePoster(file, { canShare, share })).toBe(true)
    await expect(sharePoster(file, { canShare, share })).resolves.toBe('shared')
    expect(canShare).toHaveBeenCalledWith({ files: [file] })
    expect(share).toHaveBeenCalledExactlyOnceWith({ files: [file] })
  })

  it('reports unsupported file share without invoking the system sheet', async () => {
    const share = vi.fn()
    await expect(sharePoster(file, { canShare: () => false, share })).resolves.toBe(
      'unsupported',
    )
    await expect(sharePoster(file, { share })).resolves.toBe('unsupported')
    expect(
      canSharePoster(file, {
        canShare: () => {
          throw new Error('unsupported')
        },
        share,
      }),
    ).toBe(false)
    expect(share).not.toHaveBeenCalled()
  })

  it('distinguishes cancellation from failure without consuming the PNG', async () => {
    await expect(
      sharePoster(file, {
        canShare: () => true,
        share: async () => {
          throw new DOMException('Cancelled', 'AbortError')
        },
      }),
    ).resolves.toBe('cancelled')
    await expect(
      sharePoster(file, {
        canShare: () => true,
        share: async () => {
          throw new Error('System share unavailable')
        },
      }),
    ).resolves.toBe('failed')
    expect(file.size).toBeGreaterThan(0)
    expect(file.type).toBe('image/png')
  })
})
