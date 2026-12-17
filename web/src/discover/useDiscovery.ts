import { useCallback, useEffect, useRef, useState } from 'react'
import type { Scene } from '../types'
import { newReaction, readFeed, sendReaction, type Reaction } from './feed'

type Action = { event: Reaction; scene: Scene } | { cursor?: string }

// 在五页导航上层保存交互。切换视图或标签不丢失待确认的 event_id；清屏则作废旧会话。
export function useDiscovery(
  scenes: Scene[],
  setScenes: (items: Scene[]) => void,
  onConfirmed: (scene: Scene, type: Reaction['type']) => void,
) {
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState<Action | null>(null)
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  const resetFeed = useCallback((cursor: string | null = null) => {
    active.current?.abort()
    active.current = null
    setBusy(false)
    setRetry(null)
    setNextCursor(cursor)
  }, [])

  async function run(action: Action) {
    if (active.current) return
    const request = new AbortController()
    active.current = request
    const { signal } = request
    setBusy(true)
    setRetry(null)
    let remaining = action
    try {
      if ('event' in action) {
        const { event, scene } = action
        const mock = import.meta.env.VITE_USE_MOCK === 'true'
        if (!mock) await sendReaction(event, signal)
        if (signal.aborted) return
        // 已有 201 或幂等 200 回执，下一步即使失败也只需重读首页。
        remaining = {}
        onConfirmed(scene, event.type)
        if (mock) {
          setScenes(scenes.filter((item) => item.scene_id !== event.scene_id))
          return
        }
      }
      const cursor = 'cursor' in action ? action.cursor : undefined
      const page = await readFeed(
        signal,
        cursor ? { items: scenes, next_cursor: cursor } : undefined,
      )
      if (!signal.aborted) {
        setScenes(page.items)
        setNextCursor(page.next_cursor)
      }
    } catch {
      if (!signal.aborted) setRetry(remaining)
    } finally {
      if (!signal.aborted) {
        active.current = null
        setBusy(false)
      }
    }
  }
  return {
    resetFeed,
    scenes,
    nextCursor,
    busy,
    error: retry
      ? 'event' in retry
        ? '未收到操作确认，重试不会重复计入。'
        : retry.cursor
          ? '没有加载到下一页。'
          : '操作已保存，灵感刷新失败。'
      : '',
    retry: () => retry && void run(retry),
    react: (scene: Scene, type: Reaction['type']) =>
      void run({ scene, event: newReaction(scene, type) }),
    more: () => nextCursor && void run({ cursor: nextCursor }),
  }
}
