import {
  ArrowRight,
  ChevronRight,
  Heart,
  LogOut,
  Monitor,
  ShieldCheck,
  ShoppingBag,
  Shuffle,
  SlidersHorizontal,
  Trash2,
  UserRound,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { loadExperience, revokeExperience } from './api'
import type { Scene } from './types'
import type { Product } from './design/design'
import CameraPreview from './CameraPreview'
import Dialog from './fitting/Dialog'
import Editor, { Palette } from './fitting/Editor'
import GarmentPhoto from './fitting/GarmentPhoto'
import ProductShelf from './fitting/ProductShelf'
import Checkout from './fitting/Checkout'
import ScreenShowcase from './fitting/ScreenShowcase'
import { loadMobileAddress, storeMobileAddress } from './fitting/mobileAddress'
import {
  colorName,
  cuts,
  details,
  initialLook,
  loadWardrobe,
  setShape,
  shapes,
  shuffle,
  signature,
  storeWardrobe,
  styleName,
  styles,
  type Look,
} from './fitting/looks'

const stageKey = 'yunglow:stage-session'
const mock = import.meta.env.VITE_USE_MOCK === 'true'
type Panel = 'design' | 'wardrobe' | 'checkout' | 'profile' | 'discover'
const rooms: Panel[] = ['design', 'wardrobe', 'profile', 'discover']
const cards = shapes.map((shape) => ({ ...initialLook, shape, color: styles[shape].tint }))
function startingPanel() {
  const path = location.pathname.slice(1) as Panel
  return rooms.includes(path) ? path : null
}

function wasInterrupted() {
  try {
    return localStorage.getItem(stageKey) !== null
  } catch {
    return false
  }
}

export default function App() {
  const [stage, setStage] = useState(false)
  const [reset, setReset] = useState<'failed' | 'busy' | null>(() =>
    wasInterrupted() ? 'busy' : null,
  )
  const [nextStage, setNextStage] = useState(false)
  const [products, setProducts] = useState<Product[]>([])
  const [scenes, setScenes] = useState<Scene[]>([])
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [loading, setLoading] = useState(true)
  const [notice, notify] = useState('')
  const [look, wear] = useState<Look>(initialLook)
  const [panel, show] = useState<Panel | null>(startingPanel)
  const [saved, setSaved] = useState<Look[]>(() => (wasInterrupted() ? [] : loadWardrobe()))
  const [onsiteSaved, setOnsiteSaved] = useState<Look[]>([])
  const resetting = useRef(false)
  const [session, setSession] = useState(0)
  const [videoRequest, requestVideo] = useState(0)
  const [mobileAddress, setPhoneAddress] = useState(loadMobileAddress)
  const items = stage ? onsiteSaved : saved
  const isSaved = items.some((item) => signature(item) === signature(look))
  const close = () => {
    show(null)
    if (startingPanel()) history.replaceState(null, '', '/try-on')
  }

  useEffect(() => {
    if (reset) return
    const task = new AbortController()
    setLoading(true)
    setError('')
    void loadExperience(task.signal)
      .then((data) => {
        if (task.signal.aborted) return
        setProducts(data.products)
        setScenes(data.scenes)
      })
      .catch(() => {
        if (!task.signal.aborted) setError('未连接商品服务，当前可本地试穿。')
      })
      .finally(() => {
        if (!task.signal.aborted) setLoading(false)
      })
    return () => task.abort()
  }, [reload, reset])
  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => notify(''), 2500)
    return () => window.clearTimeout(timeout)
  }, [notice])

  const switchSession = useCallback(async (enter: boolean) => {
    if (resetting.current) return
    resetting.current = true
    setSession((value) => value + 1)
    setNextStage(enter)
    setReset('busy')
    show(null)
    notify('')
    wear(initialLook)
    setOnsiteSaved([])
    setScenes([])
    setProducts([])
    setStage(false)
    try {
      localStorage.setItem(stageKey, 'pending')
      await revokeExperience()
      if (!enter) localStorage.removeItem(stageKey)
      setSaved(enter ? [] : loadWardrobe())
      setStage(enter)
      setReset(null)
      if (!enter) notify('已结束体验并清除现场内容')
    } catch {
      setReset('failed')
    } finally {
      resetting.current = false
    }
  }, [])
  useEffect(() => {
    if (wasInterrupted()) void switchSession(false)
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) location.reload()
    }
    window.addEventListener('pageshow', restore)
    return () => window.removeEventListener('pageshow', restore)
  }, [switchSession])
  function startStage() {
    try {
      localStorage.setItem(stageKey, 'pending')
    } catch {
      notify('请先允许浏览器存储，以便大屏清理现场会话')
      return
    }
    void document.documentElement.requestFullscreen?.().catch(() => {})
    void switchSession(true)
  }
  function endStage() {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    void switchSession(false)
  }

  function keep(item: Look, remove = false) {
    const rest = items.filter((s) => signature(s) !== signature(item))
    const next = remove ? rest : [item, ...rest]
    if (stage) setOnsiteSaved(next)
    else {
      setSaved(next)
      if (!storeWardrobe(next)) {
        notify('浏览器存储不可用，变更仅在本页有效')
        return
      }
    }
    notify(
      remove ? '已移出衣橱' : stage ? '已收藏，结束现场体验时清空' : '方案已收藏到本机衣橱',
    )
  }
  function step(delta: number) {
    wear((current) =>
      setShape(
        current,
        shapes[(shapes.indexOf(current.shape) + delta + shapes.length) % shapes.length],
      ),
    )
  }
  if (reset)
    return (
      <main className="reset" role="status">
        <h1>暖绒试衣间</h1>
        {reset === 'busy' ? (
          <p>正在切换现场会话…</p>
        ) : (
          <>
            <p>画面已清空，旧会话尚未撤销，请检查连接后重试。</p>
            <button className="primary" onClick={() => void switchSession(nextStage)}>
              重试清理
            </button>
          </>
        )}
      </main>
    )

  return (
    <div className={stage ? 'app stage' : 'app'}>
      {stage ? (
        <ScreenShowcase
          look={look}
          products={products.filter((product) => product.authorized)}
          custom={mobileAddress}
          change={(value) => {
            setPhoneAddress(value)
            if (!storeMobileAddress(value)) notify('地址仅在本次浏览器使用')
          }}
          exit={endStage}
        />
      ) : (
        <>
          <header className="mast">
            <div className="wrap">
              <div className="brand">
                <img src="/brand.svg" width="42" height="42" alt="" />
                <span>YUNGLOW</span>
                <b>暖绒</b>
              </div>
              <nav aria-label="主导航">
                <button aria-current={panel === null ? 'page' : undefined} onClick={close}>
                  虚拟试穿
                </button>
                <button onClick={() => show('design')}>款式定制</button>
                <button onClick={() => show('discover')}>穿搭灵感</button>
                <button
                  className="video-nav"
                  onClick={() => requestVideo((value) => value + 1)}
                >
                  实时视频换装
                </button>
              </nav>
              <div className="account">
                <button onClick={() => show('wardrobe')} aria-label="我的衣橱">
                  <Heart />
                  <span>我的衣橱</span>
                  {!!items.length && <b>{items.length}</b>}
                </button>
                {stage ? (
                  <button className="end" onClick={endStage}>
                    <LogOut />
                    结束体验
                  </button>
                ) : (
                  <button onClick={startStage} aria-label="大屏模式" className="screen-btn">
                    <Monitor />
                    <span>大屏模式</span>
                  </button>
                )}
                {!stage && (
                  <button
                    className="tool"
                    aria-label="个人中心"
                    onClick={() => show('profile')}
                  >
                    <UserRound />
                  </button>
                )}
              </div>
            </div>
          </header>
          <main className="wrap fitting-room">
            <CameraPreview
              key={session}
              look={look}
              step={step}
              notify={notify}
              onFinish={stage ? endStage : undefined}
              videoRequest={videoRequest}
            />
            <section className="config" aria-label="试穿设置">
              <div className="heading">
                <div>
                  <p className="kicker">CASHMERE COLLECTION</p>
                  <h1 aria-live="polite">{styleName(look)}</h1>
                </div>
                <button className="shuffle" onClick={() => wear(shuffle(look))}>
                  <Shuffle />
                  随机试穿
                </button>
              </div>
              <button
                className="mobile-video-entry"
                onClick={() => requestVideo((value) => value + 1)}
              >
                <span>
                  <Monitor />
                </span>
                <span>
                  <strong>实时视频换装</strong>
                  <small>开启镜头预览 · 试穿模型接口预留</small>
                </span>
                <ChevronRight />
              </button>
              <div className="cut-field">
                <p className="group-title">性别</p>
                <div role="group" aria-label="性别选择" className="choices">
                  {cuts.map((cut) => (
                    <button
                      aria-pressed={look.cut === cut}
                      key={cut}
                      onClick={() => wear({ ...look, cut })}
                    >
                      {cut}
                    </button>
                  ))}
                </div>
              </div>
              <div className="style-field">
                <div className="group-title">
                  款式
                  <button className="quick-edit link" onClick={() => show('design')}>
                    <SlidersHorizontal /> 自定义款式
                  </button>
                </div>
                <div className="cards" role="group" aria-label="款式选择">
                  {cards.map((card) => (
                    <button
                      key={card.shape}
                      aria-pressed={card.shape === look.shape}
                      aria-label={styles[card.shape].short}
                      onClick={() => wear(setShape(look, card.shape))}
                    >
                      <div className="thumb">
                        <GarmentPhoto shape={card.shape} color={card.color} />
                      </div>
                      {styles[card.shape].short}
                    </button>
                  ))}
                </div>
              </div>
              <div className="color-field">
                <p className="group-title">
                  颜色 <span>{colorName(look.color)}</span>
                </p>
                <Palette value={look} change={wear} />
              </div>
              <button className="customize" onClick={() => show('design')}>
                <SlidersHorizontal /> 自定义款式 <span>{details(look)}</span>
                <ChevronRight />
              </button>
              <div className="actions">
                <button
                  className="outline"
                  aria-pressed={isSaved}
                  onClick={() => keep(look, isSaved)}
                >
                  <Heart fill={isSaved ? 'currentColor' : 'none'} />
                  {isSaved ? '已收藏' : '收藏方案'}
                </button>
                <button className="primary" onClick={() => show('checkout')}>
                  <ShoppingBag />
                  直接购买
                </button>
              </div>
            </section>
          </main>
          <ProductShelf products={products} />
          <footer className="wrap fineprint">
            <span>
              <ShieldCheck /> 照片与视频仅在本机处理
            </span>
            <span>
              {error ? (
                <>
                  {error}
                  <button className="link" onClick={() => setReload((r) => r + 1)}>
                    重试
                  </button>
                </>
              ) : (
                '界面演示 · 商品实拍与试穿渲染待接入'
              )}
            </span>
          </footer>
          {notice && (
            <div className="toast" role="status">
              {notice}
            </div>
          )}
        </>
      )}
      {panel === 'design' && (
        <Editor
          look={look}
          close={close}
          apply={(item, save) => {
            wear(item)
            if (save) keep(item)
            close()
          }}
        />
      )}
      {panel === 'wardrobe' && (
        <Dialog title="我的衣橱" close={close}>
          {!items.length ? (
            <div className="empty">
              <Heart />
              <h3>还没有收藏的方案</h3>
              <p>选好款式和颜色，点「收藏方案」就能在这里再次试穿。</p>
              <button className="primary" onClick={close}>
                去试穿
              </button>
            </div>
          ) : (
            <>
              <p className="muted">
                {stage
                  ? '仅本次体验有效，结束后自动清空。'
                  : '保存在当前浏览器中，不含照片和录像。'}
              </p>
              <div className="closet">
                {items.map((item) => (
                  <div key={signature(item)} className="saved-row">
                    <button
                      className="product-row"
                      onClick={() => {
                        wear(item)
                        close()
                      }}
                    >
                      <div className="thumb">
                        <GarmentPhoto shape={item.shape} color={item.color} />
                      </div>
                      <div>
                        <h3>{styleName(item)}</h3>
                        <p>
                          {item.cut} · {colorName(item.color)} · {details(item)}
                        </p>
                        <span className="link">
                          再次试穿 <ArrowRight />
                        </span>
                      </div>
                    </button>
                    <button
                      className="tool"
                      onClick={() => keep(item, true)}
                      aria-label={'移除' + styleName(item)}
                    >
                      <Trash2 />
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </Dialog>
      )}
      {panel === 'checkout' && (
        <Checkout
          look={look}
          products={products}
          close={close}
          mock={mock}
          apiError={loading ? '正在加载商品…' : error}
          retry={() => setReload((r) => r + 1)}
        />
      )}
      {panel === 'profile' && (
        <Dialog title="个人中心" close={close}>
          <p className="notice">
            当前为匿名体验，{mock ? '使用隔离测试数据。' : '已选择本地商品服务。'}
            试穿图片和视频不上传。关闭相机或离开页面会停止采集。
          </p>
          <button className="customize" onClick={() => show('wardrobe')}>
            <Heart />
            我的衣橱<span>{saved.length} 个方案</span>
            <ChevronRight />
          </button>
          <button className="customize" onClick={() => show('discover')}>
            穿搭灵感<span>查看搭配</span>
            <ChevronRight />
          </button>
        </Dialog>
      )}
      {panel === 'discover' && (
        <Inspiration
          key={signature(look)}
          look={look}
          scenes={scenes}
          products={products}
          close={close}
          pick={(item) => {
            wear(item)
            close()
          }}
          keep={keep}
          skip={(id) => setScenes((all) => all.filter((item) => item.scene_id !== id))}
        />
      )}
    </div>
  )
}

function Inspiration({
  look,
  scenes,
  products,
  close,
  pick,
  keep,
  skip,
}: {
  look: Look
  scenes: Scene[]
  products: Product[]
  close: () => void
  pick: (look: Look) => void
  keep: (look: Look) => void
  skip: (id: string) => void
}) {
  const high = look.shape === 'turtleneck' || look.shape === 'halfzip'
  const warm = parseInt(look.color.slice(1, 3), 16) > parseInt(look.color.slice(5), 16)
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  async function feedback(scene: Scene, type: 'skip' | 'like', choice: Look) {
    const task = new AbortController()
    request.current = task
    setPending(true)
    try {
      if (!mock) {
        const result = await fetch('/api/v1/events', {
          signal: task.signal,
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event_id: crypto.randomUUID(),
            type,
            scene_id: scene.scene_id,
          }),
        })
        if (!result.ok) throw new Error()
      }
      if (task.signal.aborted) return
      if (type === 'like') keep(choice)
      skip(scene.scene_id)
      setMessage(type === 'like' ? '已收藏搭配方案' : '已跳过这组灵感')
    } catch {
      setMessage('未能保存偏好，请重试')
    } finally {
      setPending(false)
    }
  }
  return (
    <Dialog title="穿搭灵感" close={close}>
      <div className="notice">
        <h3>{colorName(look.color)} · 规则建议</h3>
        <p>
          {high
            ? '将头发向后梳起，露出立体领口。搭配小巧的金属耳钉，减少颈部堆叠。'
            : '自然侧分或松弛低马尾搭配细链，保留领口的留白。'}
          {warm ? '杏色腮红与暖棕唇色呼应衣身的暖调。' : '雾粉唇色与清透底妆能柔化冷调的对比。'}
        </p>
      </div>
      <p className="muted" role="status">
        {message || (scenes.length ? '以下为样衣配色灵感' : '暂无更多样衣灵感')}
      </p>
      {scenes.map((item) => {
        const sku = products
          .flatMap((product) => (product.authorized ? product.skus : []))
          .find((sku) => sku.sku_id === item.hotspots[0]?.sku_id && sku.stock > 0)
        if (!sku?.swatch_hex) return null
        const option = { ...initialLook, cut: look.cut, color: sku.swatch_hex.toLowerCase() }
        return (
          <div className="saved-row" key={item.scene_id}>
            <button className="product-row" onClick={() => pick(option)}>
              <div className="thumb">
                <GarmentPhoto shape={option.shape} color={option.color} />
              </div>
              <div>
                <h3>{item.tags.join(' · ')}</h3>
                <p>
                  {colorName(option.color)} · {styles[option.shape].name}
                </p>
                <span className="link">
                  试穿同款 <ArrowRight />
                </span>
              </div>
            </button>
            <button
              className="tool"
              aria-label="喜欢这组"
              disabled={pending}
              onClick={() => void feedback(item, 'like', option)}
            >
              <Heart />
            </button>
            <button
              className="link"
              disabled={pending}
              onClick={() => void feedback(item, 'skip', option)}
            >
              跳过
            </button>
          </div>
        )
      })}
    </Dialog>
  )
}
