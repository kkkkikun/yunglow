import type { Scene } from '../types'

export type Selection = { sku_id: string; craft_id: string | null; scene_id: string | null }

const reasons = {
  disabled: '未启用模型',
  timeout: '模型响应超时',
  upstream: '模型服务暂不可用',
  invalid: '模型回复不完整或格式不符',
}

export type Advice = {
  advice_id: string
  selection: Selection
  hair: string
  makeup: string
  accessories: string
  reason: string
  created_at: string
} & ({ source: 'model'; fallback: null } | { source: 'rules'; fallback: keyof typeof reasons })

export function sourceLabel(advice: Advice) {
  return advice.source === 'model' ? '模型建议' : `规则建议 · ${reasons[advice.fallback]}`
}

export function matchingScenes(scenes: Scene[], skuId: string) {
  return scenes.filter((scene) => scene.hotspots.some((point) => point.sku_id === skuId))
}

function text(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim()
}

function matches(data: Advice, selection: Selection, id?: string) {
  return (
    text(data?.advice_id) &&
    (!id || data.advice_id === id) &&
    data.selection?.sku_id === selection.sku_id &&
    (data.selection.craft_id ?? null) === selection.craft_id &&
    (data.selection.scene_id ?? null) === selection.scene_id &&
    [data.hair, data.makeup, data.accessories, data.reason].every(text) &&
    text(data.created_at) &&
    Number.isFinite(Date.parse(data.created_at)) &&
    ((data.source === 'model' && data.fallback === null) ||
      (data.source === 'rules' && text(data.fallback) && Object.hasOwn(reasons, data.fallback)))
  )
}

export class AdviceError extends Error {}

export async function requestAdvice(
  { sku_id, craft_id, scene_id }: Selection,
  signal: AbortSignal,
  id?: string,
): Promise<Advice> {
  const selection = { sku_id, craft_id, scene_id }
  const path = '/api/v1/stylist'
  const response = id
    ? await fetch(`${path}/${encodeURIComponent(id)}`, { signal, cache: 'no-store' })
    : await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(selection),
        signal,
      })
  if (!response.ok) {
    if (response.status === 401) throw new AdviceError('体验会话已失效，请刷新页面。')
    if (response.status === 404) throw new AdviceError('当前会话无法读取这份建议。')
    if ([409, 422].includes(response.status))
      throw new AdviceError('当前组合已不可用，请重新选款或切换场景。')
    throw new AdviceError('搭配服务暂不可用，请稍后重试。')
  }
  const data = await response.json().catch(() => null)
  if (!matches(data, selection, id)) throw new AdviceError('收到的建议与当前方案不符，请重试。')
  return data
}

// 仅在当前标签页保留最近一次建议的索引。正文必须由服务端验证本人会话后重新读取。
const storageKey = 'yunglow:last-advice'

export function savedId(selection: Selection): string | undefined {
  try {
    const ref = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null')
    if (
      ref?.sku_id === selection.sku_id &&
      ref.craft_id === selection.craft_id &&
      ref.scene_id === selection.scene_id &&
      text(ref.id) &&
      ref.id !== '.' &&
      ref.id !== '..'
    )
      return ref.id
  } catch {
    // 浏览器禁用存储或索引损坏时，仍可主动请求建议。
  }
}

export function clearSavedAdvice() {
  try {
    sessionStorage.removeItem(storageKey)
  } catch {
    // 存储不可用时仍须继续撤销现场会话。
  }
}

export function rememberAdvice({ sku_id, craft_id, scene_id }: Selection, id: string) {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify({ sku_id, craft_id, scene_id, id }))
  } catch {
    // 不因写入索引失败而隐藏当前结果。
  }
}
