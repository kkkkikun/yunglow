import { afterEach, describe, expect, it, vi } from 'vitest'
import products from '../../../contracts/examples/products.json'
import { defaultFit, estimate, smooth, type Joint } from './fit'
import {
  initialLook,
  matchSku,
  shuffle,
  signature,
  shapes,
  loadWardrobe,
  storeWardrobe,
  setShape,
} from './looks'
import { sampleColor } from './media'
import { services, submitDemoOrder } from './integrations'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('试穿款式与样图', () => {
  it('随机穿着只从预设中选，保留性别并避开当前方案', () => {
    for (const shape of shapes) {
      for (const value of [0, 0.5, 0.999]) {
        const previous = { ...initialLook, shape, cut: '男款' as const, embroidery: '暖绒' }
        const next = shuffle(previous, () => value)
        expect(shapes).toContain(next.shape)
        expect(next.shape).not.toEqual(shape)
        expect(next.color).not.toEqual(previous.color)
        expect(next.cut).toEqual(previous.cut)
        expect(next.embroidery).toEqual('')
      }
    }
  })
  it('更换版型后清除原来的名称和工艺，保留配色', () => {
    const saved = { ...initialLook, name: '秋日', leaf: true }
    expect(setShape(saved, 'vest')).toEqual({ ...initialLook, shape: 'vest' })
    expect(signature(saved)).not.toBe(signature(initialLook))
  })
  it('样图取色排除透明背景和极端亮点', () => {
    expect(sampleColor(new Uint8ClampedArray([10, 20, 30, 0]))).toBeNull()
    expect(
      sampleColor(
        new Uint8ClampedArray([
          0, 0, 0, 0, 120, 23, 11, 255, 255, 255, 255, 255, 120, 23, 11, 255,
        ]),
      ),
    ).toBe('#78170b')
  })
  it('本机衣橱跳过损坏的记录，无法存储时回报失败', () => {
    const getItem = vi
      .fn()
      .mockReturnValueOnce('no')
      .mockReturnValueOnce(
        JSON.stringify([{}, null, initialLook, { ...initialLook, color: 'no' }]),
      )
    vi.stubGlobal('localStorage', {
      getItem,
      setItem: () => {
        throw new Error()
      },
    })
    expect(loadWardrobe()).toEqual([])
    expect(loadWardrobe()).toEqual([initialLook])
    expect(storeWardrobe([initialLook])).toBe(false)
  })
})

describe('本地肩线定位', () => {
  function visiblePose() {
    const points: Joint[] = Array.from({ length: 33 }, () => ({
      x: 0.5,
      y: 0.5,
      visibility: 1,
    }))
    points[11] = { x: 0.3, y: 0.25 }
    points[12] = { x: 0.6, y: 0.23 }
    points[13] = { x: 0.25, y: 0.42 }
    points[14] = { x: 0.62, y: 0.44 }
    points[15] = { x: 0.27, y: 0.62 }
    points[16] = { x: 0.66, y: 0.61 }
    points[23] = { x: 0.35, y: 0.71 }
    points[24] = { x: 0.57, y: 0.71 }
    return points
  }
  it('相机镜像与原照的左右肩、手肘和袖口使用同一个坐标变换', () => {
    const pose = visiblePose()
    const still = estimate(pose, 800, 800)!
    const mirrored = estimate(pose, 800, 800, true)!
    expect(mirrored.left.x).toBeCloseTo(800 - still.right.x)
    expect(mirrored.arms?.[1].x).toBeCloseTo(800 - still.arms![3].x)
    expect(mirrored.waist.y).toBeCloseTo(568)
  })
  it('双肩不可用时不在镜头里悬挂衣片，照片可手动调整', () => {
    const pose = visiblePose()
    pose[11].visibility = 0.1
    expect(estimate(pose, 500, 700)).toBeNull()
    expect(estimate([], 500, 700)).toBeNull()
    expect(defaultFit(500, 700).left.x).toBeGreaterThan(0)
  })
  it('手腕丢失和肢体异常时用整件衣身', () => {
    const pose = visiblePose()
    pose[16].visibility = 0.05
    expect(estimate(pose, 500, 700)?.arms).toBeNull()
    pose[16] = { x: -1, y: 0 }
    expect(estimate(pose, 500, 700)?.arms).toBeNull()
  })
  it('静立时平滑小抖动，突然换位时重新跟踪', () => {
    const before = defaultFit(600, 700)
    const next = { ...before, left: { ...before.left, x: before.left.x + 2 } }
    const result = smooth(before, next)
    expect(result.left.x).toBeGreaterThan(before.left.x)
    expect(result.left.x).toBeLessThan(next.left.x)
    const moved = {
      ...before,
      left: { x: before.left.x + 175, y: before.left.y },
      right: { x: before.right.x + 175, y: before.right.y },
      waist: { x: before.waist.x + 175, y: before.waist.y },
    }
    expect(smooth(before, moved)).toEqual(moved)
  })
})

describe('可售边界与演示订单', () => {
  const product = products.items[0]
  const quote = {
    quote_id: 'test',
    design_id: 'x',
    product_version: 1,
    total_fen: 10000,
    currency: 'CNY' as const,
    expires_at: '2026-12-18T02:00:00Z',
  }
  it('只有测试圆领的兼容颜色与工艺可映射到服务端商品', () => {
    expect(matchSku(initialLook, [product])?.sku.sku_id).toBe('test-crewneck-camel-m')
    expect(
      matchSku({ ...initialLook, leaf: true, color: '#305a83' }, [product])?.craft?.craft_id,
    ).toBe('test-leaf-embroidery')
    expect(matchSku({ ...initialLook, leaf: true }, [{ ...product, crafts: [] }])).toBeNull()
    expect(matchSku({ ...initialLook, name: '样衣' }, [product])).toBeNull()
    expect(matchSku({ ...initialLook, shape: 'vest' }, [product])).toBeNull()
    expect(matchSku({ ...initialLook, embroidery: 'A' }, [product])).toBeNull()
    expect(matchSku({ ...initialLook, knit: '菱格' }, [product])).toBeNull()
    expect(matchSku({ ...initialLook, color: '#ffffff' }, [product])).toBeNull()
    expect(matchSku(initialLook, [{ ...product, authorized: false }])).toBeNull()
    expect(
      matchSku(initialLook, [
        { ...product, skus: product.skus.map((s) => ({ ...s, stock: 0 })) },
      ]),
    ).toBeNull()
  })
  it('未接入的能力默认关闭，本地预览不会发出订单请求', async () => {
    expect(services).toEqual({})
    const request = vi.fn()
    vi.stubGlobal('fetch', request)
    vi.stubEnv('VITE_USE_MOCK', 'true')
    vi.stubEnv('VITE_DEMO_ORDERS', 'true')
    await expect(submitDemoOrder(quote, 'key', new AbortController().signal)).rejects.toThrow(
      '尚未启用',
    )
    expect(request).not.toHaveBeenCalled()
  })
  it('重试沿用幂等键，只提交报价编号，忽略无法确认的回执', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'false')
    vi.stubEnv('VITE_DEMO_ORDERS', 'true')
    const result = { quote_id: 'test', order_no: 'demo', is_demo: true, status: 'demo_created' }
    const request = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ ...result, is_demo: false }))
      .mockResolvedValueOnce(Response.json(result))
    vi.stubGlobal('fetch', request)
    const submit = () => submitDemoOrder(quote, 'same-key', new AbortController().signal)
    await expect(submit()).rejects.toThrow('异常')
    await expect(submit()).resolves.toEqual(result)
    for (const [path, opts] of request.mock.calls) {
      expect(path).toBe('/api/v1/orders')
      expect(opts.headers['Idempotency-Key']).toBe('same-key')
      expect(JSON.parse(opts.body)).toEqual({ quote_id: 'test' })
    }
  })
})
