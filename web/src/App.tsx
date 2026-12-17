import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  Heart,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  UserRound,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { loadExperience, productSkus, revokeExperience } from './api'
import CameraPreview, { type SnapshotRef } from './CameraPreview'
import { requestSnapshot } from './share/capture'
import { TryOnPosterShare } from './share/TryOnPosterShare'
import GarmentOverlay from './tryon/GarmentOverlay'
import type { PoseFrame } from './tryon/garment'
import { DesignPanel } from './design/DesignPanel'
import { matchingSavedDesignId, selectionFor } from './design/design'
import type { Preview, SavedDesign } from './design/design'
import type { Scene, Sku } from './types'

type CatalogSku = Sku & { productName: string }
type Tab = 'discover' | 'design' | 'tryon' | 'stylist' | 'saved' | 'profile'

const tabs: { id: Tab; label: string; icon: typeof Sparkles }[] = [
  { id: 'discover', label: '灵感', icon: Sparkles },
  { id: 'tryon', label: '试穿', icon: RotateCcw },
  { id: 'stylist', label: '搭配', icon: Sparkles },
  { id: 'saved', label: '收藏', icon: Heart },
  { id: 'profile', label: '我的', icon: UserRound },
]

const stageSessionKey = 'yunglow:stage-session'

export default function App() {
  const [activeTab, setActiveTab] = useState<Tab>('discover')
  const [scenes, setScenes] = useState<Scene[]>([])
  const [skus, setSkus] = useState<CatalogSku[]>([])
  const [saved, setSaved] = useState<Scene[]>([])
  const [selectedSku, setSelectedSku] = useState('')
  const [tryOnSelection, setTryOnSelection] = useState<Preview | null>(null)
  const [savedDesign, setSavedDesign] = useState<SavedDesign | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const mockMode = import.meta.env.VITE_USE_MOCK === 'true'

  const [stageMode, setStageMode] = useState(false)
  const [locked, setLocked] = useState(() => localStorage.getItem(stageSessionKey) !== null)
  const [resetFailed, setResetFailed] = useState(false)
  const readRequest = useRef<AbortController | null>(null)
  const resetRequest = useRef<Promise<void> | null>(null)
  const sessionGeneration = useRef(0)

  const applyExperience = useCallback(
    (experience: Awaited<ReturnType<typeof loadExperience>>) => {
      const availableSkus = productSkus(experience.products)
      setScenes(experience.scenes)
      const names = new Map(
        experience.products.map((product) => [product.product_id, product.name]),
      )
      setSkus(
        availableSkus.map((sku) => ({
          ...sku,
          productName: names.get(sku.product_id) ?? sku.product_id,
        })),
      )
      setSelectedSku((current) =>
        availableSkus.some((sku) => sku.sku_id === current)
          ? current
          : (availableSkus[0]?.sku_id ?? ''),
      )
    },
    [],
  )

  const refresh = useCallback(async () => {
    readRequest.current?.abort()
    const request = new AbortController()
    readRequest.current = request
    setLoading(true)
    setError('')
    try {
      const experience = await loadExperience(request.signal)
      if (!request.signal.aborted) applyExperience(experience)
    } catch (reason) {
      if (!request.signal.aborted) {
        setError(reason instanceof Error ? reason.message : '内容加载失败，请重试。')
      }
    } finally {
      if (!request.signal.aborted) setLoading(false)
    }
  }, [applyExperience])

  const resetSession = useCallback(() => {
    if (resetRequest.current) return
    localStorage.setItem(stageSessionKey, 'pending')
    sessionGeneration.current += 1
    readRequest.current?.abort()
    setLocked(true)
    setResetFailed(false)
    setStageMode(false)
    setActiveTab('tryon')
    setScenes([])
    setSkus([])
    setSaved([])
    setSelectedSku('')
    setTryOnSelection(null)
    setSavedDesign(null)
    setError('')
    setToast('')
    resetRequest.current = (async () => {
      try {
        await revokeExperience()
        applyExperience(await loadExperience())
        localStorage.removeItem(stageSessionKey)
        setLoading(false)
        setLocked(false)
        setToast('现场体验已清屏，会话已重置')
      } catch {
        setResetFailed(true)
      } finally {
        resetRequest.current = null
      }
    })()
  }, [applyExperience])

  useEffect(() => {
    if (localStorage.getItem(stageSessionKey) !== null) resetSession()
    else void refresh()

    function restoreAfterBack(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload()
    }
    window.addEventListener('pageshow', restoreAfterBack)
    return () => {
      readRequest.current?.abort()
      window.removeEventListener('pageshow', restoreAfterBack)
    }
  }, [refresh, resetSession])

  function navigate(tab: Tab) {
    if (stageMode && tab !== 'tryon') {
      resetSession()
      return
    }
    setActiveTab(tab)
  }

  function toggleStageMode() {
    if (stageMode) resetSession()
    else {
      localStorage.setItem(stageSessionKey, 'pending')
      setStageMode(true)
    }
  }

  useEffect(() => {
    if (!toast) return
    const timeout = window.setTimeout(() => setToast(''), 2400)
    return () => window.clearTimeout(timeout)
  }, [toast])

  const selected = useMemo(
    () => skus.find((sku) => sku.sku_id === selectedSku),
    [skus, selectedSku],
  )
  const selectedDesign = useMemo(() => {
    if (!selectedSku) return null
    if (tryOnSelection?.sku.sku_id === selectedSku) return selectionFor(tryOnSelection)
    return { sku_id: selectedSku, craft_id: null, scene_id: null }
  }, [selectedSku, tryOnSelection])
  const matchingSavedId = matchingSavedDesignId(savedDesign, selectedDesign)

  async function reactToScene(scene: Scene, type: 'like' | 'skip') {
    const generation = sessionGeneration.current
    if (!mockMode) {
      try {
        const response = await fetch('/api/v1/events', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event_id: crypto.randomUUID(),
            type,
            scene_id: scene.scene_id,
          }),
        })
        if (!response.ok) throw new Error()
      } catch {
        if (generation === sessionGeneration.current) setToast('操作没有保存，请稍后重试')
        return
      }
    }
    if (generation !== sessionGeneration.current) return
    setScenes((current) => current.filter((item) => item.scene_id !== scene.scene_id))
    if (type === 'like') {
      setSaved((current) =>
        current.some((item) => item.scene_id === scene.scene_id)
          ? current
          : [...current, scene],
      )
      setToast('已记下你的灵感偏好')
    } else {
      setToast('已为你跳过这组灵感')
    }
  }

  function selectSku(sku: Sku) {
    setSelectedSku(sku.sku_id)
    setTryOnSelection(null)
    setActiveTab('tryon')
  }

  if (locked) {
    return (
      <main className="app-shell">
        <section className="empty-state" role="status">
          <h2>现场体验已暂停</h2>
          <p>{resetFailed ? '会话清理未完成，请联网后重试。' : '正在清理现场会话…'}</p>
          {resetFailed && (
            <button className="button button-dark" onClick={resetSession}>
              重试会话清理
            </button>
          )}
        </section>
      </main>
    )
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <button className="wordmark" onClick={() => navigate('discover')} aria-label="暖绒首页">
          <span className="brand-seal">Y</span>
          <span>
            暖绒<span className="brand-en">YUNGLOW</span>
          </span>
        </button>
        <div className="topbar-note">
          <span className="status-seed" /> 一点灵感，慢慢变成喜欢的样子
        </div>
        <button
          className="avatar-button"
          aria-label="个人中心"
          onClick={() => navigate('profile')}
        >
          <UserRound size={19} />
        </button>
      </header>

      {mockMode && (
        <div className="mode-banner">
          <span>演示环境</span> 当前展示隔离测试数据，不代表授权商品或真实报价
        </div>
      )}

      <section className="welcome-row">
        <div>
          <p className="eyebrow">A SOFTER WAY TO FIND YOUR STYLE</p>
          <h1>
            {activeTab === 'discover' ? (
              <>
                今天，想穿得
                <br className="mobile-break" />
                松弛一点吗？
              </>
            ) : activeTab === 'design' ? (
              '直接选款与定制'
            ) : (
              tabs.find((tab) => tab.id === activeTab)?.label
            )}
          </h1>
          <p className="welcome-copy">从一抹颜色开始，找到适合此刻的自己。</p>
        </div>
        <div className="date-chip">
          <span>今日灵感</span>
          <strong>慢一点，也很好</strong>
        </div>
      </section>

      <nav className="desktop-tabs" aria-label="主导航">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            className={activeTab === id ? 'tab active' : 'tab'}
            onClick={() => navigate(id)}
          >
            <Icon size={17} strokeWidth={1.8} />
            {label}
          </button>
        ))}
      </nav>

      {error && (
        <div className="error-card" role="alert">
          <span>{error}</span>
          <button onClick={() => void refresh()}>
            重试 <RotateCcw size={15} />
          </button>
        </div>
      )}
      {activeTab !== 'design' && loading ? (
        <div className="loading-state">
          <span className="loader" />
          正在为你准备灵感
        </div>
      ) : (
        <>
          {activeTab === 'discover' && (
            <Discover
              scenes={scenes}
              onReact={reactToScene}
              onSelect={selectSku}
              onDesign={() => setActiveTab('design')}
            />
          )}
          {activeTab === 'design' && (
            <DesignPanel
              initialSkuId={selectedSku || undefined}
              savedDesignId={matchingSavedId}
              onSaved={setSavedDesign}
              onTryOn={(preview: Preview) => {
                setSelectedSku(preview.sku.sku_id)
                setTryOnSelection(preview)
                setActiveTab('tryon')
              }}
            />
          )}
          {activeTab === 'tryon' && (
            <TryOn
              skus={skus}
              selected={selected}
              designSelection={tryOnSelection}
              onSelect={(skuId) => {
                setSelectedSku(skuId)
                setTryOnSelection(null)
              }}
              onToast={setToast}
              stageMode={stageMode}
              onToggleStage={toggleStageMode}
              onFinishStage={resetSession}
            />
          )}
          {activeTab === 'stylist' && (
            <Stylist selected={selected} onTry={() => navigate('tryon')} />
          )}
          {activeTab === 'saved' && <Saved saved={saved} skus={skus} onSelect={selectSku} />}
          {activeTab === 'profile' && <Profile mockMode={mockMode} />}
        </>
      )}

      <footer className="page-footer">
        <span>YUNGLOW · 暖绒</span>
        <span>把温柔，穿在日常里</span>
      </footer>
      <nav className="mobile-tabs" aria-label="主导航">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            className={activeTab === id ? 'mobile-tab active' : 'mobile-tab'}
            onClick={() => navigate(id)}
          >
            <Icon size={20} strokeWidth={1.8} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </main>
  )
}

function Discover({
  scenes,
  onReact,
  onSelect,
  onDesign,
}: {
  scenes: Scene[]
  onReact: (scene: Scene, type: 'like' | 'skip') => void
  onSelect: (sku: Sku) => void
  onDesign: () => void
}) {
  return (
    <section className="discover-content">
      <div className="discover-toolbar">
        <div>
          <p className="eyebrow">从商品开始</p>
          <span>已经有喜欢的款式？直接选款并查看服务端报价。</span>
        </div>
        <button className="button button-dark" onClick={onDesign}>
          直接选款
        </button>
      </div>
      {!scenes.length ? (
        <Empty title="今天的灵感看完啦" copy="换个颜色，继续发现新的可能。" />
      ) : (
        <div className="discover-grid">
          {scenes.map((scene, index) => {
            const sku = scene.hotspots[0]?.sku
            return (
              <article
                className={`inspiration-card inspiration-${index % 3}`}
                key={scene.scene_id}
              >
                <div className="scene-art" aria-label="AI 搭配灵感图测试素材">
                  <span className="art-orb" />
                  <span className="art-sun" />
                  <div className={`art-knit knit-${index % 3}`}>
                    <span className="knit-neck" />
                    <span className="knit-sleeve left" />
                    <span className="knit-sleeve right" />
                  </div>
                  <div className="scene-label">
                    <span>AI 搭配灵感图</span>
                    <span>测试素材</span>
                  </div>
                  <span className="scene-number">0{index + 1}</span>
                </div>
                <div className="scene-meta">
                  <div className="scene-title">
                    <div>
                      <p className="scene-tags">{scene.tags.join(' · ')}</p>
                      <h2>
                        {index === 0 ? '柔软日常' : index === 1 ? '温暖通勤' : '自在时刻'}
                      </h2>
                    </div>
                    <button
                      className="round-icon"
                      aria-label="跳过这组灵感"
                      onClick={() => void onReact(scene, 'skip')}
                    >
                      <ArrowDownRight size={17} />
                    </button>
                  </div>
                  <p className="reason-line">
                    <Sparkles size={14} />
                    {scene.reason}
                  </p>
                  <div className="scene-actions">
                    <button className="text-action" onClick={() => void onReact(scene, 'like')}>
                      <Heart size={16} />
                      喜欢这组
                    </button>
                    {sku && (
                      <button className="link-action" onClick={() => onSelect(sku)}>
                        看看同款 <ChevronRight size={15} />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}

function TryOn({
  skus,
  selected,
  designSelection,
  onSelect,
  onToast,
  stageMode,
  onToggleStage,
  onFinishStage,
}: {
  skus: Sku[]
  selected?: CatalogSku
  designSelection: Preview | null
  onSelect: (id: string) => void
  onToast: (message: string) => void
  stageMode: boolean
  onToggleStage: () => void
  onFinishStage: () => void
}) {
  const [cameraRunning, setCameraRunning] = useState(false)
  const [leafCraft, setLeafCraft] = useState(false)
  const poseFrameRef = useRef<PoseFrame | null>(null)
  const activeDesignSelection =
    designSelection?.sku.sku_id === selected?.sku_id ? designSelection : null
  const color = activeDesignSelection?.sku.swatch_hex ?? selected?.swatch_hex ?? '#a8a18d'
  const craft = leafCraft ? 'leaf' : 'none'
  const selectedCraft = activeDesignSelection?.craft?.name
  const craftName =
    (leafCraft ? '示意叶纹' : '无叠加') + (selectedCraft ? ` · 定制选择：${selectedCraft}` : '')
  const [garmentVisible, setGarmentVisible] = useState(false)
  const snapshotRef = useRef<SnapshotRef['current']>(null)
  const capture = useCallback(
    (signal: AbortSignal) => requestSnapshot(snapshotRef, { color, craft }, signal),
    [color, craft],
  )
  const cameraState = useCallback((running: boolean) => setCameraRunning(running), [])
  const capturePose = useCallback((frame: PoseFrame | null) => {
    poseFrameRef.current = frame
    if (!frame) setGarmentVisible(false)
  }, [])
  useLayoutEffect(() => {
    poseFrameRef.current = null
  }, [selected?.sku_id, activeDesignSelection, leafCraft])

  return (
    <section className={stageMode ? 'tryon-layout stage-mode' : 'tryon-layout'}>
      <div className="tryon-intro">
        <p className="eyebrow">YOUR MOMENT, YOUR MIRROR</p>
        {stageMode ? (
          <h2>
            门店现场体验
            <br />
            已准备就绪。
          </h2>
        ) : (
          <h2>
            试着感受，
            <br />
            它是不是你的颜色。
          </h2>
        )}
        <p>开启相机后，姿态识别在当前设备完成。结束体验时会关闭相机并清空画面。</p>
        <button className="stage-toggle" onClick={onToggleStage}>
          {stageMode ? '退出门店现场模式' : '开启门店大屏现场模式'}
        </button>
        <div className="privacy-card">
          <ShieldCheck size={19} />
          <div>
            <strong>你的影像留在本机</strong>
            <span>不上传、不保存，也不用于训练。</span>
          </div>
        </div>
      </div>
      <div className="tryon-stage">
        <CameraPreview
          key={stageMode ? 'stage' : 'personal'}
          onRunningChange={cameraState}
          onPoseFrame={capturePose}
          snapshotRef={snapshotRef}
          onFinish={stageMode ? onFinishStage : undefined}
          overlay={
            <GarmentOverlay
              frameRef={poseFrameRef}
              appearance={{ color, craft }}
              onVisibleChange={setGarmentVisible}
            />
          }
        />
        <div className="poster-entry">
          <p className="poster-entry-note">
            保持肩部和上半身在镜头内，衣片出现后点击生成。海报不包含姿态点。
          </p>
          <TryOnPosterShare
            key={`${stageMode}:${selected?.sku_id}`}
            input={
              cameraRunning && garmentVisible && selected
                ? {
                    frame: capture,
                    productName: activeDesignSelection?.product.name ?? selected.productName,
                    colorName: activeDesignSelection?.sku.color_name ?? selected.color_name,
                    craftName,
                    brandLabel: 'YUNGLOW 暖绒',
                    testMaterial: true,
                  }
                : null
            }
          />
        </div>
      </div>
      <div className="tryon-picker">
        <div className="section-heading">
          <div>
            <p className="eyebrow">TEST COLLECTION</p>
            <h3>选择测试颜色</h3>
          </div>
          <span className="tiny-tag">隔离测试商品</span>
        </div>
        <div className="sku-list">
          {skus.map((sku) => (
            <button
              key={sku.sku_id}
              className={selected?.sku_id === sku.sku_id ? 'sku-card chosen' : 'sku-card'}
              onClick={() => onSelect(sku.sku_id)}
            >
              <span
                className="yarn-swatch"
                style={{ backgroundColor: sku.swatch_hex || '#a8a18d' }}
              />
              <span className="sku-copy">
                <strong>{sku.color_name}</strong>
                <small>测试色 · {sku.size ?? 'M'}</small>
              </span>
              {selected?.sku_id === sku.sku_id && <Check size={17} />}
            </button>
          ))}
        </div>
        {activeDesignSelection ? (
          <>
            <p className="selected-note">
              当前选择：{activeDesignSelection.product.name} ·{' '}
              {activeDesignSelection.sku.color_name}
              {' · '}
              {activeDesignSelection.craft?.name ?? '不加工艺'}
            </p>
            <p className="selected-note">
              定制选择已传入。当前叠加层使用隔离测试织纹，不代表真实商品纹理或工艺。
            </p>
          </>
        ) : selected ? (
          <p className="selected-note">
            当前选择：{selected.color_name} · 演示价格 ¥{(selected.base_fen / 100).toFixed(2)}
          </p>
        ) : null}
        <button
          className="button button-dark"
          type="button"
          aria-pressed={leafCraft}
          onClick={() => setLeafCraft((current) => !current)}
          style={{ marginTop: 8 }}
        >
          {leafCraft ? '取消叶片刺绣' : '添加叶片刺绣'}
          <span className="tiny-tag">测试工艺 · 测试织物纹理</span>
        </button>
      </div>
      <div className="tryon-status">
        <span className={cameraRunning ? 'status-indicator on' : 'status-indicator'} />
        {cameraRunning ? '相机运行中 · CPU 姿态点基线' : '相机已关闭'}
        <button className="share-probe" onClick={() => void probeFileShare(onToast)}>
          测试手机文件分享
        </button>
        <span className="status-local">本地处理</span>
      </div>
    </section>
  )
}

function Stylist({ selected, onTry }: { selected?: Sku; onTry: () => void }) {
  return (
    <section className="editorial-card stylist-card">
      <div className="editorial-top">
        <span className="editorial-kicker">A LITTLE STYLE NOTE</span>
        <span className="sparkle-mark">
          <Sparkles size={21} />
        </span>
      </div>
      <h2>
        留一点空白，
        <br />
        让柔软替你说话。
      </h2>
      <p>试着搭配 {selected?.color_name ?? '测试色'}，用简单的轮廓留出自在的呼吸感。</p>
      <div className="stylist-tags">
        <span>低马尾</span>
        <span>淡玫瑰妆</span>
        <span>银色耳饰</span>
      </div>
      <div className="rule-note">
        <span className="rule-dot" />
        规则建议 · 隔离测试示例，未调用外部模型
      </div>
      <button className="button button-dark" onClick={onTry}>
        去试穿 <ArrowUpRight size={17} />
      </button>
    </section>
  )
}

function Saved({
  saved,
  skus,
  onSelect,
}: {
  saved: Scene[]
  skus: Sku[]
  onSelect: (sku: Sku) => void
}) {
  const savedScenes = saved
  return savedScenes.length ? (
    <section className="saved-grid">
      {savedScenes.map((scene) => (
        <article className="saved-card" key={scene.scene_id}>
          <span className="tiny-tag">AI 搭配灵感图 · 测试素材</span>
          <h2>{scene.tags.join(' / ')}</h2>
          <p>{scene.reason}</p>
          <button
            className="link-action"
            onClick={() => {
              const sku = skus.find((item) => item.sku_id === scene.hotspots[0]?.sku_id)
              if (sku) onSelect(sku)
            }}
          >
            查看关联测试款 <ChevronRight size={15} />
          </button>
        </article>
      ))}
    </section>
  ) : (
    <Empty title="喜欢的灵感会留在这里" copy="回到灵感页，收藏一组你喜欢的颜色。" />
  )
}

async function probeFileShare(onToast: (message: string) => void) {
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    onToast('当前浏览器不支持系统文件分享')
    return
  }
  const canvas = document.createElement('canvas')
  canvas.width = 480
  canvas.height = 320
  const context = canvas.getContext('2d')
  if (!context) {
    onToast('无法生成分享探测图片')
    return
  }
  context.fillStyle = '#e9ede6'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = '#526953'
  context.font = '24px sans-serif'
  context.fillText('YUNGLOW 分享能力探测', 32, 150)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) {
    onToast('无法生成分享探测图片')
    return
  }
  const file = new File([blob], 'yunglow-share-probe.png', { type: 'image/png' })
  if (!navigator.canShare({ files: [file] })) {
    onToast('当前设备不支持分享图片文件')
    return
  }
  try {
    await navigator.share({ files: [file], title: '暖绒分享能力探测' })
    onToast('系统文件分享已打开')
  } catch (error) {
    onToast(
      error instanceof DOMException && error.name === 'AbortError'
        ? '已取消分享探测'
        : '系统分享未完成',
    )
  }
}

function Profile({ mockMode }: { mockMode: boolean }) {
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
      <p className="profile-footnote">本页面未接入真实商品、订单或支付。</p>
    </section>
  )
}

function Empty({ title, copy }: { title: string; copy: string }) {
  return (
    <div className="empty-state">
      <div className="empty-icon">
        <Heart size={22} />
      </div>
      <h2>{title}</h2>
      <p>{copy}</p>
    </div>
  )
}
