import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Heart,
  House,
  LayoutGrid,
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
import { Stylist } from './stylist/Stylist'
import { clearSavedAdvice } from './stylist/advice'
import { DesignPanel } from './design/DesignPanel'
import { matchingSavedDesignId, selectionFor } from './design/design'
import type { Preview, SavedDesign } from './design/design'
import { OrdersPanel } from './orders/OrdersPanel'
import type { Scene, Sku } from './types'
import { Discover } from './discover/Discover'
import { useDiscovery } from './discover/useDiscovery'
import { appearanceFromSelection, type GarmentAppearance } from './tryon/garment'
import { StoreDisplay } from './store/StoreDisplay'
import { performStageReset, type StageResetMode } from './store/stageReset'

type CatalogSku = Sku & { productName: string }
type Tab = 'discover' | 'catalog' | 'design' | 'tryon' | 'stylist' | 'saved' | 'profile'

const tabs: { id: Tab; label: string; icon: typeof Sparkles }[] = [
  { id: 'discover', label: '首页', icon: House },
  { id: 'catalog', label: '分类', icon: LayoutGrid },
  { id: 'tryon', label: '实时试穿', icon: RotateCcw },
  { id: 'saved', label: '衣橱', icon: Heart },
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
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const mockMode = import.meta.env.VITE_USE_MOCK === 'true'

  const [stageMode, setStageMode] = useState(false)
  const [stageLive, setStageLive] = useState(false)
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
      if (!request.signal.aborted) applyExperience(experience)
    } catch (reason) {
      if (!request.signal.aborted) {
        setError(reason instanceof Error ? reason.message : '内容加载失败，请重试。')
      }
    } finally {
      if (!request.signal.aborted) setLoading(false)
    }
  }, [applyExperience])

  const runStageReset = useCallback(
    (mode: StageResetMode) => {
      if (resetRequest.current) return
      resetRequest.current = (async () => {
        try {
          await performStageReset(mode, {
            begin: (resetMode) => {
              localStorage.setItem(stageSessionKey, 'pending')
              resetFeed()
              readRequest.current?.abort()
              setLocked(true)
              setResetFailed(false)
              setStageMode(resetMode === 'next-customer')
              setStageLive(false)
              setActiveTab('tryon')
              setScenes([])
              setSkus([])
              setSaved([])
              setSelectedSku('')
              setSelectedSceneId(undefined)
              setTryOnSelection(null)
              setSavedDesign(null)
              clearSavedAdvice()
              setError('')
              setToast('')
            },
            revoke: revokeExperience,
            load: async () => {
              applyExperience(await loadExperience())
            },
            complete: (resetMode) => {
              localStorage.removeItem(stageSessionKey)
              setLoading(false)
              setLocked(false)
              setToast(
                resetMode === 'next-customer'
                  ? '已清屏，等待下一位顾客'
                  : '现场体验已清屏，会话已重置',
              )
            },
            fail: () => setResetFailed(true),
          })
        } finally {
          resetRequest.current = null
        }
      })()
    },
    [applyExperience, resetFeed],
  )

  const resetSession = useCallback(() => runStageReset('exit'), [runStageReset])
  const finishStageCustomer = useCallback(() => runStageReset('next-customer'), [runStageReset])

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
  const activePreview = tryOnSelection?.sku.sku_id === selectedSku ? tryOnSelection : null
  const matchingSavedId = matchingSavedDesignId(savedDesign, selectedDesign)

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

  if (stageMode) {
    return (
      <div className="stage-app">
        {stageLive ? (
          <TryOn
            skus={skus}
            selected={selected}
            designSelection={tryOnSelection}
            onSelect={setSelectedSku}
            onToast={setToast}
            stageMode
            onToggleStage={() => setStageLive(false)}
            onFinishStage={finishStageCustomer}
          />
        ) : (
          <StoreDisplay
            skus={skus}
            scenes={scenes}
            onSelectSku={setSelectedSku}
            onStartTryOn={() => setStageLive(true)}
            onExit={resetSession}
          />
        )}
        {toast && (
          <div className="toast" role="status">
            {toast}
          </div>
        )}
      </div>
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
              '定制你的羊绒'
            ) : activeTab === 'catalog' ? (
              '挑一件喜欢的'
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
          {activeTab === 'catalog' && (
            <CatalogPage
              skus={skus}
              onDesign={(skuId) => {
                setSelectedSku(skuId)
                setSelectedSceneId(undefined)
                setTryOnSelection(null)
                setActiveTab('design')
              }}
              onTryOn={(skuId) => {
                setSelectedSku(skuId)
                setSelectedSceneId(undefined)
                setTryOnSelection(null)
                setActiveTab('tryon')
              }}
            />
          )}
          {activeTab === 'design' && (
            <DesignPanel
              initialSkuId={selectedSku || undefined}
              initialSceneId={selectedSceneId}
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
          {(activeTab === 'stylist' || (activeTab === 'tryon' && !stageMode)) && (
            <Stylist
              key={JSON.stringify(selectedDesign)}
              selection={selectedDesign}
              color={activePreview?.sku.color_name ?? selected?.color_name}
              craft={activePreview?.craft?.name}
              scenes={[...scenes, ...saved]}
            >
              {activeTab === 'stylist' && (
                <button className="button" onClick={() => navigate('tryon')}>
                  去试穿 <ArrowUpRight size={17} />
                </button>
              )}
            </Stylist>
          )}
          {activeTab === 'saved' && <Saved saved={saved} skus={skus} onSelect={selectSku} />}
          {activeTab === 'profile' && (
            <>
              <Profile mockMode={mockMode} />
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
    return { color, craft: leafCraft ? 'leaf' : 'none' }
  }, [baseAppearance, color, leafCraft])
  const selectedCraft = activeDesignSelection?.craft?.name
  const craftName =
    (leafCraft ? '示意叶纹' : '无叠加') + (selectedCraft ? ` · 定制选择：${selectedCraft}` : '')
  const [garmentVisible, setGarmentVisible] = useState(false)
  const snapshotRef = useRef<SnapshotRef['current']>(null)
  const capture = useCallback(
    (signal: AbortSignal) => requestSnapshot(snapshotRef, appearance, signal),
    [appearance],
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
          {stageMode ? '返回大屏展示' : '开启门店大屏现场模式'}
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
              appearance={appearance}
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
                    embroideryText: activeDesignSelection?.embroidery_text ?? undefined,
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
          onClick={() => setLeafCraftOverride({ selectionKey, value: !leafCraft })}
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

function CatalogPage({
  skus,
  onDesign,
  onTryOn,
}: {
  skus: CatalogSku[]
  onDesign: (skuId: string) => void
  onTryOn: (skuId: string) => void
}) {
  const [active, setActive] = useState('全部')
  const [detailId, setDetailId] = useState<string | null>(null)
  const groups = ['全部', ...new Set(skus.map((sku) => sku.productName))]
  const visible = active === '全部' ? skus : skus.filter((sku) => sku.productName === active)
  const detail = skus.find((sku) => sku.sku_id === detailId)
  return (
    <section className="catalog-page" aria-label="商品分类">
      {detail ? (
        <div className="catalog-detail">
          <button className="catalog-back" onClick={() => setDetailId(null)}>
            ‹ 返回分类
          </button>
          <div className="catalog-detail-layout">
            <div className="catalog-detail-photo">
              <img src={detail.photo_url} alt={`${detail.productName} ${detail.color_name}`} />
            </div>
            <div className="catalog-detail-info">
              <p className="eyebrow">YUNGLOW CASHMERE</p>
              <h2>{detail.productName}</h2>
              <strong className="catalog-detail-price">
                ¥{(detail.base_fen / 100).toFixed(2)}
              </strong>
              <p>颜色 · {detail.color_name}</p>
              <div className="catalog-color-list" aria-label="可选颜色">
                {skus
                  .filter((sku) => sku.product_id === detail.product_id)
                  .map((sku) => (
                    <button
                      key={sku.sku_id}
                      aria-label={sku.color_name}
                      aria-pressed={sku.sku_id === detail.sku_id}
                      onClick={() => setDetailId(sku.sku_id)}
                      style={{ background: sku.swatch_hex }}
                    />
                  ))}
              </div>
              <p className="catalog-detail-note">
                选择颜色后可继续配置工艺，系统将按当前商品目录提供报价。
              </p>
              <div className="catalog-detail-actions">
                <button className="button" onClick={() => onTryOn(detail.sku_id)}>
                  实时试穿
                </button>
                <button className="button button-dark" onClick={() => onDesign(detail.sku_id)}>
                  自定义款式 <ChevronRight size={16} />
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="catalog-intro">
            <div>
              <p className="eyebrow">CASHMERE, MADE PERSONAL</p>
              <h2>从喜欢的一款开始</h2>
              <p>挑选商家目录中的商品与颜色，再进入定制预览。</p>
            </div>
            <span>{skus.length} 个可选颜色</span>
          </div>
          <div className="catalog-filters" role="group" aria-label="按商品筛选">
            {groups.map((group) => (
              <button
                key={group}
                aria-pressed={active === group}
                onClick={() => setActive(group)}
              >
                {group}
              </button>
            ))}
          </div>
          {visible.length ? (
            <div className="catalog-grid">
              {visible.map((sku) => (
                <article className="catalog-card" key={sku.sku_id}>
                  <button className="catalog-photo" onClick={() => setDetailId(sku.sku_id)}>
                    <img
                      src={sku.photo_url}
                      alt={`${sku.productName} ${sku.color_name}`}
                      loading="lazy"
                      onError={(event) => {
                        event.currentTarget.hidden = true
                        event.currentTarget.parentElement?.classList.add('is-placeholder')
                      }}
                    />
                    <span className="catalog-swatch" style={{ background: sku.swatch_hex }} />
                  </button>
                  <div className="catalog-card-copy">
                    <div>
                      <small>{sku.productName}</small>
                      <h3>{sku.color_name}</h3>
                    </div>
                    <strong>¥{(sku.base_fen / 100).toFixed(2)}</strong>
                  </div>
                  <button
                    className="button button-dark catalog-choose"
                    onClick={() => setDetailId(sku.sku_id)}
                  >
                    查看商品 <ChevronRight size={16} />
                  </button>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <h2>商品目录暂不可用</h2>
              <p>连接商品服务后，这里会显示可选款式与色卡。</p>
            </div>
          )}
        </>
      )}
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
      <p className="profile-footnote">订单仅用于演示，不接入真实支付或履约。</p>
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
