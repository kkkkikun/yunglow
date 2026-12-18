import { Sparkles } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Scene } from '../types'
import {
  AdviceError,
  matchingScenes,
  rememberAdvice,
  requestAdvice,
  savedId,
  sourceLabel,
  type Advice,
  type Selection,
} from './advice'
import './stylist.css'

type Props = {
  selection: Selection | null
  color?: string
  craft?: string
  scenes: Scene[]
  children?: ReactNode
  favoritedAdviceIds?: ReadonlySet<string>
  onToggleAdviceFavorite?: (advice: Advice) => void
}

export function Stylist({
  selection,
  color,
  craft,
  scenes,
  children,
  favoritedAdviceIds,
  onToggleAdviceFavorite,
}: Props) {
  const [chosen, setChosen] = useState('')
  const options = selection ? matchingScenes(scenes, selection.sku_id) : []
  const sceneId = options.some((scene) => scene.scene_id === chosen) ? chosen : null
  return (
    <section className="editorial-card stylist-card" aria-label="搭配建议">
      <div className="editorial-top">
        <span className="editorial-kicker">A LITTLE STYLE NOTE</span>
        <span className="sparkle-mark">
          <Sparkles size={21} />
        </span>
      </div>
      <h2>{color ? `${color}，怎么搭？` : '先选一件喜欢的款式'}</h2>
      {selection && color && (
        <>
          <p>{craft ?? '不加工艺'} · 从发型、妆造到配饰</p>
          {options.length > 0 && (
            <label className="stylist-scene">
              搭配场景
              <select value={sceneId ?? ''} onChange={(event) => setChosen(event.target.value)}>
                <option value="">不指定场景</option>
                {options.map((scene, index) => (
                  <option key={scene.scene_id} value={scene.scene_id}>
                    灵感 {index + 1} · {scene.tags.join(' / ')}
                  </option>
                ))}
              </select>
            </label>
          )}
          {import.meta.env.VITE_USE_MOCK === 'true' ? (
            <p>演示环境未连接搭配服务。</p>
          ) : (
            <AdviceNote
              key={sceneId ?? ''}
              selection={{ ...selection, scene_id: sceneId }}
              favoritedAdviceIds={favoritedAdviceIds}
              onToggleAdviceFavorite={onToggleAdviceFavorite}
            />
          )}
        </>
      )}
      {children}
    </section>
  )
}

// 每次更换 SKU、工艺或场景均重新挂载。只读回看可自动发起，新建只能由用户点击。
function AdviceNote({
  selection,
  favoritedAdviceIds,
  onToggleAdviceFavorite,
}: {
  selection: Selection
  favoritedAdviceIds?: ReadonlySet<string>
  onToggleAdviceFavorite?: (advice: Advice) => void
}) {
  const [advice, setAdvice] = useState<Advice | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)

  async function load(current: Selection, id?: string) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    setAdvice(null)
    try {
      const result = await requestAdvice(current, controller.signal, id)
      if (controller.signal.aborted) return
      setAdvice(result)
      if (!id) rememberAdvice(current, result.advice_id)
    } catch (reason) {
      if (!controller.signal.aborted) {
        setError(reason instanceof AdviceError ? reason.message : '暂时无法读取建议，请重试。')
      }
    } finally {
      if (!controller.signal.aborted) {
        request.current = null
        setBusy(false)
      }
    }
  }

  const { sku_id, craft_id, scene_id } = selection
  useLayoutEffect(() => {
    const current = { sku_id, craft_id, scene_id }
    const id = savedId(current)
    if (id) void load(current, id)
    return () => {
      request.current?.abort()
      request.current = null
    }
  }, [sku_id, craft_id, scene_id])

  return (
    <div className="stylist-note" aria-live="polite" aria-busy={busy}>
      {error && <p role="alert">{error}</p>}
      {advice && (
        <>
          <div className="rule-note">
            <span className="rule-dot" />
            {sourceLabel(advice)}
          </div>
          <div className="stylist-tags">
            <span>发型 · {advice.hair}</span>
            <span>妆造 · {advice.makeup}</span>
            <span>配饰 · {advice.accessories}</span>
          </div>
          <p>{advice.reason}</p>
          {onToggleAdviceFavorite && (
            <button
              className="link-action"
              type="button"
              onClick={() => onToggleAdviceFavorite(advice)}
            >
              {favoritedAdviceIds?.has(advice.advice_id)
                ? '已收藏这条建议（点击取消）'
                : '收藏这条建议'}
            </button>
          )}
        </>
      )}
      <button
        className="button button-dark"
        type="button"
        disabled={busy}
        onClick={() => void load(selection)}
      >
        {busy ? '正在获取搭配建议…' : advice ? '重新获取搭配建议' : '获取搭配建议'}
      </button>
    </div>
  )
}
