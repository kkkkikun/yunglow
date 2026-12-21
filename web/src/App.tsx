import {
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
import CameraPreview, { type SnapshotRef, type StillCaptureRef } from './CameraPreview'
import type { HandSwipeDirection } from './tryon/handSwipe'
import { requestSnapshot } from './share/capture'
import { TryOnPosterShare } from './share/TryOnPosterShare'
import GarmentOverlay from './tryon/GarmentOverlay'
import type { PoseFrame } from './tryon/garment'
import { Stylist } from './stylist/Stylist'
import { clearSavedAdvice, type Advice } from './stylist/advice'
import { DesignPanel } from './design/DesignPanel'
import { matchingSavedDesignId, selectionFor } from './design/design'
import type { Preview, SavedDesign } from './design/design'
import { OrdersPanel } from './orders/OrdersPanel'
import {
  deleteFavorite,
  listFavorites,
  putFavorite,
  type Favorite,
  type FavoriteKind,
} from './profile/api'
import { Profile } from './profile/Profile'
import type { Scene, Sku } from './types'
import { Discover } from './discover/Discover'
import { useDiscovery } from './discover/useDiscovery'
import { appearanceFromSelection, type GarmentAppearance } from './tryon/garment'
import { StorePhotoTryOn } from './tryon/StorePhotoTryOn'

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
  const [selectedSceneId, setSelectedSceneId] = useState<string | undefined>()
  const [tryOnSelection, setTryOnSelection] = useState<Preview | null>(null)
  const [savedDesign, setSavedDesign] = useState<SavedDesign | null>(null)
  const [favorites, setFavorites] = useState<Favorite[]>([])
  const [savedAdvice, setSavedAdvice] = useState<Advice | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const mockMode = import.meta.env.VITE_USE_MOCK === 'true'

  function rememberFavorite(favorite: Favorite) {
    setFavorites((current) =>
      current.some(
        (item) => item.kind === favorite.kind && item.target_id === favorite.target_id,
      )
        ? current
        : [...current, favorite],
    )
  }

  function syncFavorite(kind: FavoriteKind, targetId: string) {
    putFavorite(kind, targetId)
      .then(rememberFavorite)
      .catch(() => {})
  }

  function toggleFavorite(kind: FavoriteKind, targetId: string) {
    const exists = favorites.some((item) => item.kind === kind && item.target_id === targetId)
    if (!exists) {
      syncFavorite(kind, targetId)
      return
    }
    setFavorites((current) =>
      current.filter((item) => !(item.kind === kind && item.target_id === targetId)),
    )
    deleteFavorite(kind, targetId).catch(() => {})
  }

  function handleSavedDesign(design: SavedDesign) {
    setSavedDesign(design)
    syncFavorite('design', design.design_id)
  }

  function toggleAdviceFavorite(advice: Advice) {
    const exists = favorites.some(
      (item) => item.kind === 'advice' && item.target_id === advice.advice_id,
    )
    if (exists) {
      toggleFavorite('advice', advice.advice_id)
      if (savedAdvice?.advice_id === advice.advice_id) setSavedAdvice(null)
      return
    }
    setSavedAdvice(advice)
    syncFavorite('advice', advice.advice_id)
  }

  const [stageMode, setStageMode] = useState(false)
  const [locked, setLocked] = useState(() => localStorage.getItem(stageSessionKey) !== null)
  const [resetFailed, setResetFailed] = useState(false)
  const readRequest = useRef<AbortController | null>(null)
  const resetRequest = useRef<Promise<void> | null>(null)
  const { resetFeed, ...discovery } = useDiscovery(scenes, setScenes, (scene, type) => {
    if (type === 'like') {
      setSaved((current) =>
        current.some((item) => item.scene_id === scene.scene_id)
          ? current
          : [...current, scene],
      )
      setToast('已记下你的灵感偏好')
      syncFavorite('scene', scene.scene_id)
    } else {
      setToast('已为你跳过这组灵感')
    }
  })

  const applyExperience = useCallback(
    (experience: Awaited<ReturnType<typeof loadExperience>>) => {
      const availableSkus = productSkus(experience.products)
      resetFeed(experience.nextCursor)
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
    [resetFeed],
  )

  const refresh = useCallback(async () => {
    readRequest.current?.abort()
    const request = new AbortController()
    readRequest.current = request
    setLoading(true)
    setError('')
    try {
      const experience = await loadExperience(request.signal)
      if (!request.signal.aborted) {
        applyExperience(experience)
        listFavorites()
          .then((items) => {
            if (!request.signal.aborted) setFavorites(items)
          })
          .catch(() => {})
      }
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
    resetFeed()
    readRequest.current?.abort()
    setLocked(true)
    setResetFailed(false)
    setStageMode(false)
    setActiveTab('tryon')
    setScenes([])
    setSkus([])
    setSaved([])
    setSelectedSku('')
    setSelectedSceneId(undefined)
    setTryOnSelection(null)
    setSavedDesign(null)
    setFavorites([])
    setSavedAdvice(null)
    clearSavedAdvice()
    setError('')
    setToast('')
    resetRequest.current = (async () => {
      try {
        await revokeExperience()
        applyExperience(await loadExperience())
        setFavorites(await listFavorites().catch(() => []))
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
  }, [applyExperience, resetFeed])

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
      window.scrollTo({ top: 0 })
      return
    }
    setActiveTab(tab)
    window.scrollTo({ top: 0 })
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
  const activePreview = tryOnSelection?.sku.sku_id === selectedSku ? tryOnSelection : null
  const matchingSavedId = matchingSavedDesignId(savedDesign, selectedDesign)
  const favoriteProductIds = useMemo(
    () =>
      new Set(
        favorites.filter((item) => item.kind === 'product').map((item) => item.target_id),
      ),
    [favorites],
  )
  const favoriteAdviceIds = useMemo(
    () =>
      new Set(favorites.filter((item) => item.kind === 'advice').map((item) => item.target_id)),
    [favorites],
  )

  function selectSku(sku: Sku) {
    setSelectedSku(sku.sku_id)
    setSelectedSceneId(undefined)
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
              {...discovery}
              loadFailed={Boolean(error)}
              skus={skus}
              onDesign={(skuId, sceneId) => {
                if (skuId) {
                  setSelectedSku(skuId)
                  setTryOnSelection(null)
                }
                setSelectedSceneId(sceneId)
                setActiveTab('design')
              }}
            />
          )}
          {activeTab === 'design' && (
            <DesignPanel
              initialSkuId={selectedSku || undefined}
              initialSceneId={selectedSceneId}
              savedDesignId={matchingSavedId}
              onSaved={handleSavedDesign}
              favoritedProductIds={favoriteProductIds}
              onToggleProductFavorite={(productId) => toggleFavorite('product', productId)}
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
          {(activeTab === 'stylist' || (activeTab === 'tryon' && !stageMode)) && (
            <Stylist
              key={JSON.stringify(selectedDesign)}
              selection={selectedDesign}
              color={activePreview?.sku.color_name ?? selected?.color_name}
              craft={activePreview?.craft?.name}
              scenes={[...scenes, ...saved]}
              favoritedAdviceIds={favoriteAdviceIds}
              onToggleAdviceFavorite={toggleAdviceFavorite}
            >
              {activeTab === 'stylist' && (
                <button className="button" onClick={() => navigate('tryon')}>
                  去试穿 <ArrowUpRight size={17} />
                </button>
              )}
            </Stylist>
          )}
          {activeTab === 'saved' && (
            <Saved
              favorites={favorites}
              scenes={scenes}
              saved={saved}
              skus={skus}
              savedDesign={savedDesign}
              savedAdvice={savedAdvice}
              onSelect={selectSku}
              onRemove={toggleFavorite}
            />
          )}
          {activeTab === 'profile' && (
            <>
              <Profile mockMode={mockMode} onToast={setToast} />
              <OrdersPanel />
            </>
          )}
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
  const [leafCraftOverride, setLeafCraftOverride] = useState<{
    selectionKey: string
    value: boolean
  } | null>(null)
  const poseFrameRef = useRef<PoseFrame | null>(null)
  const activeDesignSelection =
    designSelection?.sku.sku_id === selected?.sku_id ? designSelection : null
  const color = activeDesignSelection?.sku.swatch_hex ?? selected?.swatch_hex ?? '#a8a18d'
  const selectionKey = activeDesignSelection
    ? `${activeDesignSelection.sku.sku_id}:${activeDesignSelection.craft?.craft_id ?? ''}`
    : ''
  const baseAppearance = useMemo(
    () =>
      activeDesignSelection
        ? {
            ...appearanceFromSelection(activeDesignSelection),
            embroideryText: activeDesignSelection.embroidery_text ?? undefined,
            embroideryPosition: activeDesignSelection.embroidery_position ?? undefined,
            embroideryColor: activeDesignSelection.embroidery_color
              ? {
                  warm_gold: '#b18443',
                  ivory: '#fff3d8',
                  dark_brown: '#594133',
                }[activeDesignSelection.embroidery_color]
              : undefined,
          }
        : null,
    [activeDesignSelection],
  )
  const override =
    leafCraftOverride?.selectionKey === selectionKey ? leafCraftOverride.value : null
  const leafCraft = override ?? baseAppearance?.craft === 'leaf'
  const appearance = useMemo<GarmentAppearance>(() => {
    if (baseAppearance) {
      return {
        ...baseAppearance,
        craft: leafCraft ? 'leaf' : 'none',
      }
    }
    return { skuId: selected?.sku_id, color, craft: leafCraft ? 'leaf' : 'none' }
  }, [baseAppearance, color, leafCraft, selected?.sku_id])
  const selectedCraft = activeDesignSelection?.craft?.name
  const craftName =
    (leafCraft ? '示意叶纹' : '无叠加') + (selectedCraft ? ` · 定制选择：${selectedCraft}` : '')
  const [garmentVisible, setGarmentVisible] = useState(false)
  const snapshotRef = useRef<SnapshotRef['current']>(null)
  const stillCaptureRef = useRef<StillCaptureRef['current']>(null)
  const capture = useCallback(
    (signal: AbortSignal) => requestSnapshot(snapshotRef, appearance, signal),
    [appearance],
  )
  const cameraState = useCallback((running: boolean) => setCameraRunning(running), [])
  const handleHandGesture = useCallback(
    (direction: HandSwipeDirection) => {
      if (!stageMode || !selected || skus.length < 2) return
      const currentIndex = skus.findIndex((sku) => sku.sku_id === selected.sku_id)
      if (currentIndex < 0) return
      const offset = direction === 'right' ? 1 : -1
      const next = skus[(currentIndex + offset + skus.length) % skus.length]
      if (!next || next.sku_id === selected.sku_id) return
      onSelect(next.sku_id)
      onToast(direction === 'right' ? '右滑切换到下一款' : '左滑切换到上一款')
    },
    [onSelect, onToast, selected, skus, stageMode],
  )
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
          onHandGesture={stageMode ? handleHandGesture : undefined}
          snapshotRef={snapshotRef}
          stillCaptureRef={stillCaptureRef}
          onFinish={stageMode ? onFinishStage : undefined}
          overlay={
            <GarmentOverlay
              frameRef={poseFrameRef}
              appearance={appearance}
              onVisibleChange={setGarmentVisible}
            />
          }
        />
        <div className="poster-entry">
          <p className="poster-entry-note">
            保持双肩入镜，坐姿时可只露出上半身，衣片出现后点击生成。海报不包含姿态点。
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
                    embroideryText: activeDesignSelection?.embroidery_text ?? undefined,
                    brandLabel: 'YUNGLOW 暖绒',
                    testMaterial: true,
                  }
                : null
            }
          />
        </div>
        {stageMode &&
          selected?.product_id === 'demo-top-charcoal' &&
          import.meta.env.VITE_ENABLE_PHOTO_TRYON === 'true' && (
            <StorePhotoTryOn
              key={selectionKey}
              cameraRef={stillCaptureRef}
              selectionKey={selectionKey}
              cameraRunning={cameraRunning}
            />
          )}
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
          onClick={() => setLeafCraftOverride({ selectionKey, value: !leafCraft })}
          style={{ marginTop: 8 }}
        >
          {leafCraft ? '取消叶片刺绣' : '添加叶片刺绣'}
          <span className="tiny-tag">测试工艺 · 样衣试穿示意</span>
        </button>
      </div>
      <div className="tryon-status">
        <span className={cameraRunning ? 'status-indicator on' : 'status-indicator'} />
        {cameraRunning ? '相机运行中 · 本地姿态识别' : '相机已关闭'}
        {stageMode && cameraRunning && <span className="gesture-hint">左右挥手切换款式</span>}
        <button className="share-probe" onClick={() => void probeFileShare(onToast)}>
          测试手机文件分享
        </button>
        <span className="status-local">本地处理</span>
      </div>
    </section>
  )
}

function Saved({
  favorites,
  scenes,
  saved,
  skus,
  savedDesign,
  savedAdvice,
  onSelect,
  onRemove,
}: {
  favorites: Favorite[]
  scenes: Scene[]
  saved: Scene[]
  skus: CatalogSku[]
  savedDesign: SavedDesign | null
  savedAdvice: Advice | null
  onSelect: (sku: Sku) => void
  onRemove: (kind: FavoriteKind, targetId: string) => void
}) {
  const sceneById = new Map([...scenes, ...saved].map((scene) => [scene.scene_id, scene]))
  const sceneFavorites = favorites.filter((item) => item.kind === 'scene')
  const productFavorites = favorites.filter((item) => item.kind === 'product')
  const designFavorites = favorites.filter((item) => item.kind === 'design')
  const adviceFavorites = favorites.filter((item) => item.kind === 'advice')

  if (!favorites.length) {
    return (
      <Empty
        title="喜欢的灵感会留在这里"
        copy="回到灵感页点喜欢，或在定制与搭配页收藏，内容会出现在这四组清单里。"
      />
    )
  }

  return (
    <div>
      {sceneFavorites.length > 0 && (
        <>
          <h2 className="saved-heading">灵感场景</h2>
          <section className="saved-grid">
            {sceneFavorites.map((favorite) => {
              const scene = sceneById.get(favorite.target_id)
              return (
                <article className="saved-card" key={`scene-${favorite.target_id}`}>
                  <span className="tiny-tag">AI 搭配灵感图 · 测试素材</span>
                  <h2>{scene ? scene.tags.join(' / ') : '已收藏灵感'}</h2>
                  <p>{scene ? scene.reason : `场景编号：${favorite.target_id}`}</p>
                  {scene && (
                    <button
                      className="link-action"
                      onClick={() => {
                        const sku = skus.find(
                          (item) => item.sku_id === scene.hotspots[0]?.sku_id,
                        )
                        if (sku) onSelect(sku)
                      }}
                    >
                      查看关联测试款 <ChevronRight size={15} />
                    </button>
                  )}
                  <button
                    className="saved-remove"
                    onClick={() => onRemove('scene', favorite.target_id)}
                  >
                    取消收藏
                  </button>
                </article>
              )
            })}
          </section>
        </>
      )}
      {productFavorites.length > 0 && (
        <>
          <h2 className="saved-heading">商品</h2>
          <section className="saved-grid">
            {productFavorites.map((favorite) => {
              const productSku = skus.find((item) => item.product_id === favorite.target_id)
              return (
                <article className="saved-card" key={`product-${favorite.target_id}`}>
                  <span className="tiny-tag">已收藏商品</span>
                  <h2>{productSku?.productName ?? favorite.target_id}</h2>
                  <p>已收藏的商品，可在定制页直接选款。</p>
                  {productSku && (
                    <button className="link-action" onClick={() => onSelect(productSku)}>
                      查看关联款式 <ChevronRight size={15} />
                    </button>
                  )}
                  <button
                    className="saved-remove"
                    onClick={() => onRemove('product', favorite.target_id)}
                  >
                    取消收藏
                  </button>
                </article>
              )
            })}
          </section>
        </>
      )}
      {designFavorites.length > 0 && (
        <>
          <h2 className="saved-heading">定制方案</h2>
          <section className="saved-grid">
            {designFavorites.map((favorite) => {
              const design = savedDesign?.design_id === favorite.target_id ? savedDesign : null
              const sku = design
                ? skus.find((item) => item.sku_id === design.sku_id)
                : undefined
              return (
                <article className="saved-card" key={`design-${favorite.target_id}`}>
                  <span className="tiny-tag">已保存方案</span>
                  <h2>{sku ? `${sku.productName} · ${sku.color_name}` : '已保存的定制方案'}</h2>
                  <p>方案编号：{favorite.target_id}</p>
                  {sku && (
                    <button className="link-action" onClick={() => onSelect(sku)}>
                      查看并试穿 <ChevronRight size={15} />
                    </button>
                  )}
                  <button
                    className="saved-remove"
                    onClick={() => onRemove('design', favorite.target_id)}
                  >
                    取消收藏
                  </button>
                </article>
              )
            })}
          </section>
        </>
      )}
      {adviceFavorites.length > 0 && (
        <>
          <h2 className="saved-heading">搭配建议</h2>
          <section className="saved-grid">
            {adviceFavorites.map((favorite) => {
              const advice = savedAdvice?.advice_id === favorite.target_id ? savedAdvice : null
              return (
                <article className="saved-card" key={`advice-${favorite.target_id}`}>
                  <span className="tiny-tag">搭配建议</span>
                  <h2>{advice ? `搭配建议 · ${advice.hair}` : '已收藏的搭配建议'}</h2>
                  <p>{advice ? advice.reason : `建议编号：${favorite.target_id}`}</p>
                  <button
                    className="saved-remove"
                    onClick={() => onRemove('advice', favorite.target_id)}
                  >
                    取消收藏
                  </button>
                </article>
              )
            })}
          </section>
        </>
      )}
    </div>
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
  context.fillStyle = '#f5f5f7'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = '#0a0a0a'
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
