import { UserRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { clearPreferences, getPreferences, savePreferences, type Preferences } from './api'

function parseTags(text: string): string[] {
  const seen = new Set<string>()
  for (const part of text.split(/[,，、\n]/)) {
    const value = part.trim()
    if (value) seen.add(value)
  }
  return [...seen]
}

function formatTags(tags: string[]): string {
  return tags.join('，')
}

export function Profile({
  mockMode,
  onToast,
}: {
  mockMode: boolean
  onToast: (message: string) => void
}) {
  const [colors, setColors] = useState('')
  const [styles, setStyles] = useState('')
  const [occasions, setOccasions] = useState('')
  const [budget, setBudget] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    getPreferences()
      .then((preferences) => {
        if (cancelled) return
        setColors(formatTags(preferences.colors))
        setStyles(formatTags(preferences.styles))
        setOccasions(formatTags(preferences.occasions))
        setBudget(
          preferences.budget_max_fen === null ? '' : String(preferences.budget_max_fen / 100),
        )
      })
      .catch(() => {
        if (!cancelled) setError('偏好读取失败，请确认会话后重试。')
      })
    return () => {
      cancelled = true
    }
  }, [])

  async function save() {
    const budgetText = budget.trim()
    let budgetMaxFen: number | null = null
    if (budgetText) {
      const yuan = Number(budgetText)
      if (!Number.isFinite(yuan) || yuan < 0) {
        setError('预算上限请填写不小于 0 的金额（元），留空表示不限。')
        return
      }
      budgetMaxFen = Math.round(yuan * 100)
    }
    const preferences: Preferences = {
      colors: parseTags(colors),
      styles: parseTags(styles),
      occasions: parseTags(occasions),
      budget_max_fen: budgetMaxFen,
    }
    setBusy(true)
    setError('')
    try {
      await savePreferences(preferences)
      onToast('偏好已保存')
    } catch {
      setError('偏好保存失败，请重试。')
    } finally {
      setBusy(false)
    }
  }

  async function clear() {
    if (!window.confirm('清除显式与行为偏好？已收藏的内容和演示订单会保留。')) return
    setBusy(true)
    setError('')
    try {
      await clearPreferences()
      setColors('')
      setStyles('')
      setOccasions('')
      setBudget('')
      onToast('偏好已清除，收藏和订单保留')
    } catch {
      setError('偏好清除失败，请重试。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="profile-card">
      <div className="profile-avatar">
        <UserRound size={27} />
      </div>
      <div>
        <p className="eyebrow">YOUR PRIVATE SPACE</p>
        <h2>今天也辛苦了。</h2>
        <p>当前为匿名体验，无需注册。</p>
      </div>
      <div className="profile-divider" />
      <div className="profile-line">
        <span>体验模式</span>
        <strong>{mockMode ? '隔离测试样例' : '本地 API'}</strong>
      </div>
      <div className="profile-line">
        <span>影像处理</span>
        <strong>仅本机，不上传</strong>
      </div>
      <div className="profile-line">
        <span>相机状态</span>
        <strong>离开试穿页时关闭</strong>
      </div>
      <form
        className="profile-editor"
        aria-label="偏好设置"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <label>
          喜欢的颜色
          <input
            value={colors}
            onChange={(event) => setColors(event.target.value)}
            placeholder="如：测试蓝，炭灰"
          />
        </label>
        <label>
          风格偏好
          <input
            value={styles}
            onChange={(event) => setStyles(event.target.value)}
            placeholder="如：简约，通勤"
          />
        </label>
        <label>
          适用场合
          <input
            value={occasions}
            onChange={(event) => setOccasions(event.target.value)}
            placeholder="如：日常，通勤"
          />
        </label>
        <label>
          预算上限（元）
          <input
            value={budget}
            onChange={(event) => setBudget(event.target.value)}
            inputMode="decimal"
            placeholder="留空表示不限"
          />
        </label>
        {error && (
          <p className="profile-error" role="alert">
            {error}
          </p>
        )}
        <div className="profile-actions">
          <button className="button button-dark" type="submit" disabled={busy}>
            {busy ? '处理中…' : '保存偏好'}
          </button>
          <button className="button" type="button" disabled={busy} onClick={() => void clear()}>
            清除偏好
          </button>
        </div>
        <p className="profile-hint">
          多个标签以逗号分隔。清除偏好只影响推荐排序，不删除收藏与订单。
        </p>
      </form>
      <p className="profile-footnote">订单仅用于演示，不接入真实支付或履约。</p>
    </section>
  )
}
