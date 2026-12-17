import {
  ArrowRight,
  BadgeCheck,
  Camera,
  CircleStop,
  ExternalLink,
  QrCode,
  Settings2,
  Sparkles,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import Dialog from './Dialog'
import { colorName, styleName, type Look } from './looks'
import { originAddress, type MobileAddress } from './mobileAddress'
import type { Product } from '../design/design'

type Props = {
  look: Look
  products: Product[]
  custom: string
  change: (value: string) => void
  exit: () => void
}

export default function ScreenShowcase({ look, products, custom, change, exit }: Props) {
  const [settings, setSettings] = useState(false)
  const [draft, setDraft] = useState(custom)
  const [videoRequest, requestVideo] = useState(0)
  const address: MobileAddress = originAddress(
    window.location.origin,
    custom || import.meta.env.VITE_MOBILE_URL || '',
  )

  function save(value: string) {
    change(value.trim())
    setDraft(value.trim())
    setSettings(false)
  }

  return (
    <main className="showcase" aria-label="羊绒定制大屏展示">
      <header className="showcase-head">
        <div className="showcase-brand">
          <img src="/brand.svg" width="42" height="42" alt="" />
          <span>YUNGLOW</span>
          <b>暖绒</b>
        </div>
        <span className="showcase-season">ORDOS CASHMERE · 一绒一世界</span>
        <div className="showcase-head-actions">
          <button
            className="address-trigger"
            onClick={() => {
              setDraft(custom || import.meta.env.VITE_MOBILE_URL || '')
              setSettings(true)
            }}
          >
            <Settings2 /> 二维码设置
          </button>
          <button className="showcase-exit" onClick={exit}>
            结束展示 <ArrowRight />
          </button>
        </div>
      </header>

      <section className="showcase-main">
        <div className="showcase-copy">
          <div className="stage-video-heading">
            <div>
              <p className="showcase-kicker">
                <Sparkles /> 鄂尔多斯 · 中国羊绒之都
              </p>
              <h1>
                实时
                <br />
                <span>换装预览</span>
              </h1>
            </div>
            <span className="stage-orientation-note">视频窗口 · 9:16 适配</span>
          </div>
          <StageVideoSlot request={videoRequest} />
          <div className="stage-video-footnote">
            <BadgeCheck /> 摄像头画面仅作本机预览，商品试穿模型接口待接入
          </div>
        </div>

        <div className="showcase-visual">
          <div className="stage-side">
            <div className="stage-control-panel">
              <div>
                <p className="stage-panel-label">LIVE FITTING</p>
                <h2>换装操作区</h2>
                <span>
                  {styleName(look)} · {colorName(look.color)}
                </span>
              </div>
              <div className="stage-control-actions">
                <button
                  className="stage-control-button"
                  type="button"
                  onClick={() => requestVideo((value) => value + 1)}
                >
                  <Camera /> 开启视频换装
                </button>
              </div>
            </div>
            <div className="stage-qr-panel">
              <div className="stage-qr-title">手机继续搭配</div>
              <aside
                className={'qr-card ' + (address.url ? '' : 'qr-unavailable')}
                aria-label="手机定制二维码"
              >
                <div className="qr-heading">
                  <span>YOUR STYLE, YOUR STORY</span>
                  <QrCode />
                </div>
                {address.url ? (
                  <QRCodeSVG
                    value={address.url}
                    size={420}
                    level="M"
                    bgColor="#ffffff"
                    fgColor="#3f513d"
                    marginSize={4}
                    title="扫描二维码，在手机上打开暖绒定制页"
                  />
                ) : (
                  <div className="qr-empty">
                    <QrCode />
                    <strong>设置手机页面地址</strong>
                    <span>使用手机可访问的网页地址生成二维码</span>
                  </div>
                )}
                <div className="qr-caption">
                  <strong>{address.url ? '扫码开始搭配' : '请先连接手机页面'}</strong>
                  <span>
                    {address.url
                      ? address.secure
                        ? '在线定制 · 安全连接'
                        : '可在线浏览 · 相机功能需要 HTTPS'
                      : '点击右上角「二维码设置」'}
                  </span>
                  {address.url && <code>{address.url}</code>}
                </div>
                <button
                  className="qr-settings"
                  onClick={() => {
                    setDraft(custom || import.meta.env.VITE_MOBILE_URL || '')
                    setSettings(true)
                  }}
                >
                  <Settings2 /> 设置手机访问地址
                </button>
              </aside>
            </div>
            <ProductRail products={products} />
          </div>
        </div>
      </section>

      <footer className="showcase-footer">
        <span>鄂尔多斯 · 羊绒柔软好生活</span>
        <span>扫码进入手机搭配 · 结束展示后现场内容自动清除</span>
      </footer>

      {settings && (
        <MobileAddressDialog value={draft} close={() => setSettings(false)} save={save} />
      )}
    </main>
  )
}

function StageVideoSlot({ request }: { request: number }) {
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const [active, setActive] = useState(false)
  const [error, setError] = useState('')
  const toggleRef = useRef<() => void>(() => {})

  useEffect(
    () => () => {
      stream.current?.getTracks().forEach((track) => track.stop())
    },
    [],
  )

  const toggle = useCallback(async () => {
    if (active) {
      stream.current?.getTracks().forEach((track) => track.stop())
      stream.current = null
      if (video.current) video.current.srcObject = null
      setActive(false)
      return
    }
    setError('')
    try {
      const input = await navigator.mediaDevices.getUserMedia({ video: true, audio: false })
      stream.current = input
      if (video.current) {
        video.current.srcObject = input
        await video.current.play()
      }
      setActive(true)
    } catch {
      setError('摄像头暂不可用，视频换装接口仍可继续接入')
    }
  }, [active])

  useEffect(() => {
    toggleRef.current = () => void toggle()
  }, [toggle])

  useEffect(() => {
    if (request > 0) toggleRef.current()
  }, [request])

  return (
    <div className={'stage-video-window ' + (active ? 'is-live' : '')}>
      <video ref={video} muted playsInline aria-label="实时换装视频画面" />
      {!active && (
        <div className="stage-video-placeholder">
          <div className="stage-video-icon">
            <Camera />
          </div>
          <strong>9:16 实时视频窗口</strong>
          <span>接入服装模型后，在这里叠加换装结果</span>
        </div>
      )}
      <div className="stage-video-status">
        <i /> {active ? '实时画面' : '视频接口预留'}
      </div>
      <button className="stage-video-toggle" type="button" onClick={() => void toggle()}>
        {active ? (
          <>
            <CircleStop /> 停止视频
          </>
        ) : (
          <>
            <Camera /> 开启视频
          </>
        )}
      </button>
      {error && <span className="stage-video-error">{error}</span>}
    </div>
  )
}

function ProductRail({ products }: { products: Product[] }) {
  const featured = products.flatMap((product) =>
    product.skus
      .filter((sku) => sku.stock > 0 && sku.photo_url && !sku.sku_id.startsWith('test-'))
      .filter((sku) => !sku.product_id.startsWith('test-'))
      .map((sku) => ({ product, sku })),
  )
  const rail = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const timer = window.setInterval(() => {
      const element = rail.current
      if (!element) return
      const card = element.querySelector<HTMLElement>('.stage-product-card')
      const max = element.scrollWidth - element.clientWidth
      if (element.scrollLeft >= max - 8) element.scrollTo({ left: 0, behavior: 'smooth' })
      else element.scrollBy({ left: card?.offsetWidth ?? 180, behavior: 'smooth' })
    }, 5000)
    return () => window.clearInterval(timer)
  }, [])
  return (
    <section className="stage-products" aria-label="推荐商品">
      <div className="stage-products-head">
        <div>
          <p className="stage-panel-label">EDITORIAL PICKS</p>
          <h2>品牌羊绒精选</h2>
        </div>
        <span>每 5 秒滚动</span>
      </div>
      <div className="stage-product-rail" ref={rail}>
        {featured.map(({ product, sku }) => (
          <article className="stage-product-card" key={sku.sku_id}>
            <div className="stage-product-image">
              <img
                src={sku.photo_url}
                alt={product.name + ' · ' + sku.color_name}
                loading="lazy"
              />
            </div>
            <div className="stage-product-meta">
              <strong>{product.name}</strong>
              <span>
                {sku.color_name} · {sku.size ?? ''}
              </span>
            </div>
          </article>
        ))}
        {!featured.length && (
          <div className="stage-product-empty">授权商品图片接入后将在此轮播</div>
        )}
      </div>
    </section>
  )
}

function MobileAddressDialog({
  value,
  close,
  save,
}: {
  value: string
  close: () => void
  save: (value: string) => void
}) {
  const [input, setInput] = useState(value)
  const [error, setError] = useState('')

  return (
    <Dialog title="设置手机访问地址" close={close}>
      <p className="muted">
        填写手机能打开的完整网页地址，页面路径和参数会保留。手机和电脑连接同一 Wi-Fi
        后，也可以填写电脑可访问的局域网 IP 或域名。
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          const result = originAddress(window.location.origin, input)
          if (!input.trim() || !result.url) {
            setError('请填写有效的 http:// 或 https:// 网址，不能使用 localhost。')
            return
          }
          save(input)
        }}
      >
        <label className="phone-url-label">
          手机打开的网址
          <input
            aria-label="手机访问地址"
            type="url"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
            placeholder="http://电脑地址:5173/try-on"
            value={input}
            onChange={(event) => {
              setInput(event.target.value)
              setError('')
            }}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="notice">
          <strong>摄像头使用</strong>
          <p>
            手机网页要开相机试穿时，需要可信的 HTTPS 地址。局域网纯 HTTP
            仍可选款、换色和调整衣片。
          </p>
        </div>
        <button className="primary mobile-save" type="submit">
          <ExternalLink /> 生成手机二维码
        </button>
      </form>
    </Dialog>
  )
}
