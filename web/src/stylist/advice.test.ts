import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearSavedAdvice,
  matchingScenes,
  rememberAdvice,
  requestAdvice,
  savedId,
  sourceLabel,
} from './advice'

const selection = { sku_id: '蓝', craft_id: null, scene_id: null }
const valid = {
  advice_id: 'a 1',
  selection,
  hair: '低马尾',
  makeup: '自然妆',
  accessories: '耳钉',
  reason: '露出领口',
  source: 'rules',
  fallback: 'disabled',
  created_at: '2026-12-17T00:00:00Z',
}

function respond(value: unknown, status = 200) {
  const fetch = vi.fn().mockResolvedValue(Response.json(value, { status }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

afterEach(() => vi.unstubAllGlobals())

describe('搭配建议', () => {
  it('只发送当前选择，不上传商品事实或本地字段', async () => {
    const current = { ...selection, craft_id: '绣', scene_id: '通勤' }
    const fetch = respond({ ...valid, selection: current }, 201)
    const signal = new AbortController().signal
    const preview = { ...current, photo_url: '/local-only', user_id: 'test' }
    await requestAdvice(preview, signal)
    expect(fetch).toHaveBeenCalledWith('/api/v1/stylist', {
      signal,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(current),
    })
  })

  it('只列出含当前 SKU 热点的场景，不把同款异色当作匹配', () => {
    const scene = {
      scene_id: 's',
      image_url: '',
      image_kind: 'ai_inspiration' as const,
      tags: [],
      reason: '',
      hotspots: [
        { x: 0.2, y: 0.3, sku_id: '驼' },
        { x: 0.8, y: 0.3, sku_id: '蓝' },
      ],
    }
    expect(matchingScenes([scene], '蓝')).toEqual([scene])
    expect(matchingScenes([scene], '红')).toEqual([])
  })

  it.each([
    ['rules', 'disabled', '规则建议 · 未启用模型'],
    ['rules', 'timeout', '规则建议 · 模型响应超时'],
    ['rules', 'invalid', '规则建议 · 模型回复不完整或格式不符'],
    ['rules', 'upstream', '规则建议 · 模型服务暂不可用'],
    ['model', null, '模型建议'],
  ])('区分 %s / %s', async (source, fallback, label) => {
    respond({ ...valid, source, fallback })
    expect(sourceLabel(await requestAdvice(selection, new AbortController().signal))).toBe(
      label,
    )
  })

  it.each([
    { hair: '' },
    { makeup: '   ' },
    { accessories: 42 },
    { reason: null },
    { advice_id: '' },
    { created_at: 'invalid' },
    { selection: { ...selection, sku_id: '驼' } },
    { selection: { ...selection, craft_id: '绣' } },
    { selection: { ...selection, scene_id: '通勤' } },
    { source: 'model' },
    { fallback: null },
    { fallback: 'toString' },
    { source: 'other' },
  ])('拒绝无效响应 %j', async (change) => {
    respond({ ...valid, ...change })
    await expect(requestAdvice(selection, new AbortController().signal)).rejects.toThrow('不符')
  })

  it('回看通过同源 GET，拒绝建议编号错配，不自动创建', async () => {
    const fetch = respond(valid)
    const signal = new AbortController().signal
    await expect(requestAdvice(selection, signal, 'a 2')).rejects.toThrow('不符')
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/v1/stylist/a%202', {
      signal,
      cache: 'no-store',
    })
  })

  it.each([401, 403, 404, 409, 422, 500])(
    'HTTP %d 不展示内部报错、不伪造规则建议',
    async (status) => {
      respond({ message: 'internal' }, status)
      await expect(requestAdvice(selection, new AbortController().signal)).rejects.not.toThrow(
        'internal',
      )
    },
  )

  it('只按选择记住最近一次索引，现场重置后清空', () => {
    const data = new Map<string, string>()
    vi.stubGlobal('sessionStorage', {
      getItem: data.get.bind(data),
      setItem: data.set.bind(data),
      removeItem: data.delete.bind(data),
    })
    rememberAdvice(selection, valid.advice_id)
    expect(savedId(selection)).toBe(valid.advice_id)
    expect(savedId({ ...selection, sku_id: '驼' })).toBeUndefined()
    expect(savedId({ ...selection, craft_id: '绣' })).toBeUndefined()
    expect(savedId({ ...selection, scene_id: '通勤' })).toBeUndefined()
    clearSavedAdvice()
    expect(data.size).toBe(0)
  })
})
