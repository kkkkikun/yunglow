import { studioUrl } from './studio'
import { useEffect, useState } from 'react'
import { Settings2, X, ArrowRight, Camera } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { loadMobileAddress, storeMobileAddress, originAddress } from './fitting/mobileAddress'
import { shoots } from './shoots'
import { Brand } from './Pieces'
import Mirror from './Mirror'
import { photos, read, write, type Item } from './collection'
import Dialog from './fitting/Dialog'
export default function Display({
  exit,
  notify,
  items,
  finish,
}: {
  exit: () => void
  notify: (s: string) => void
  items: Item[]
  finish: () => void
}) {
  const [theme, choose] = useState(() => read('theme', 0)),
    [manual, mode] = useState(() => read('mode', 0)),
    [settings, panel] = useState(false),
    [online, found] = useState(false),
    [live, enter] = useState(false),
    [look, wear] = useState(shoots[0].look),
    [address, change] = useState(loadMobileAddress),
    [index, next] = useState(0)
  const url = originAddress(location.origin, address || import.meta.env.VITE_MOBILE_URL).url
  const qr = (
    <button className="scan" onClick={() => !url && panel(true)}>
      {url ? (
        <>
          <span>
            扫码试穿 <ArrowRight />
          </span>
          <QRCodeSVG value={url} size={280} marginSize={4} />
        </>
      ) : (
        '设置扫码地址'
      )}
    </button>
  )
  useEffect(() => {
    const m = navigator.mediaDevices
    const check = () =>
      m
        ?.enumerateDevices?.()
        .then((ds) => found(ds.some((d) => d.kind === 'videoinput')))
        .catch(() => found(false))
    check()
    m?.addEventListener('devicechange', check)
    const id = setInterval(() => {
      if (!live && !settings) next((n) => n + 1)
    }, 8500)
    return () => {
      clearInterval(id)
      m?.removeEventListener('devicechange', check)
    }
  }, [live, settings])
  const featured = items.filter((i) => i.photo)
  const gallery = theme === 1 ? [photos[2], photos[4], photos[5], photos[6]] : photos
  const slides = [...gallery, ...featured.map((i) => i.detail)]
  const k = (index + (!theme && innerWidth < innerHeight ? 2 : 0)) % slides.length
  const featuredItem = featured[k - gallery.length]
  const garmentTypes = [
    'Cashmere Sweater',
    'Cashmere Cardigan',
    'Cashmere Coat',
    'Cashmere Jacket',
    'Cashmere Vest',
    'Cashmere Trousers',
    'Cashmere Skirt',
    'Cashmere Set',
    'Cashmere Scarf',
  ]
  const label = featuredItem
    ? `${
        featuredItem.group === '女装'
          ? "Women's"
          : featuredItem.group === '男装'
            ? "Men's"
            : featuredItem.group === '中性'
              ? 'Unisex'
              : 'Featured'
      } ${garmentTypes[featuredItem.type] || 'Cashmere Style'}`
    : undefined
  const canTry = manual === 1 || (!manual && online)
  return live ? (
    <Mirror
      stage
      qr={url ? qr : null}
      look={look}
      wear={wear}
      leave={() => {
        finish()
        enter(false)
        wear(shoots[0].look)
      }}
      notify={notify}
    />
  ) : (
    <div className={'campaign theme' + theme}>
      <header>
        <Brand />
        <small>INNER MONGOLIA</small>
        <button aria-label="大屏设置" onClick={() => panel(true)}>
          <Settings2 />
        </button>
        <button aria-label="退出展示" onClick={exit}>
          <X />
        </button>
      </header>
      <svg className="mega" viewBox="0 0 1000 160" preserveAspectRatio="none">
        <text
          x="5"
          y="148"
          fontFamily="Arial,sans-serif"
          fontSize="196"
          fontWeight="1000"
          stroke="white"
          strokeWidth="6"
          fill="white"
          textLength="982"
          lengthAdjust="spacingAndGlyphs"
        >
          ERDOS
        </text>
      </svg>
      <div className="campaignArt" key={index}>
        <img src={slides[k]} alt={label || 'Featured cashmere style'} />
        <div className="loupe" style={{ backgroundImage: 'url(' + slides[k] + ')' }} />
        <small>{theme ? 'PRINT DETAIL' : 'FINE KNIT'}</small>
      </div>
      <footer>
        <div>
          <em>
            {label ||
              (theme
                ? 'Cashmere in motion.'
                : k === 2
                  ? 'Soft in bloom.'
                  : 'The touch of cashmere.')}
          </em>
          {canTry && (
            <>
              <button
                onClick={() =>
                  location.replace(
                    studioUrl(
                      'stage',
                      items.find((i) => i.productId === 'demo-top-charcoal')?.sku,
                    ),
                  )
                }
              >
                商品试穿与海报
              </button>
              <button onClick={() => enter(true)}>
                <Camera />
                现场试穿
              </button>
            </>
          )}
        </div>
        <small>
          {String(k + 1).padStart(2, '0')} / {String(slides.length).padStart(2, '0')}
        </small>
        <img src={slides[(k + 1) % slides.length]} alt="" />
        {qr}
      </footer>
      {settings && (
        <Dialog title="大屏设置" close={() => panel(false)}>
          <div className="settings">
            <label>
              展示主题
              <select
                value={theme}
                onChange={(e) => {
                  const n = +e.target.value
                  choose(n)
                  write('theme', n)
                  next(0)
                }}
              >
                <option value="0">原绒 · 黑白</option>
                <option value="1">印花 · 撞色</option>
              </select>
            </label>
            <label>
              工作模式
              <select
                value={manual}
                onChange={(e) => {
                  const n = +e.target.value
                  mode(n)
                  write('mode', n)
                }}
              >
                <option value="0">自动检测摄像头</option>
                <option value="1">允许现场试穿</option>
                <option value="2">仅广告展示</option>
              </select>
            </label>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const a = String(new FormData(e.currentTarget).get('address')).trim()
                if (a && !originAddress(location.origin, a).url) {
                  notify('请填写手机可访问的完整网址')
                  return
                }
                change(a)
                if (!storeMobileAddress(a)) notify('仅当前页面生效')
                panel(false)
              }}
            >
              <label>
                扫码打开手机首页
                <input
                  type="url"
                  name="address"
                  defaultValue={address}
                  placeholder="https://…"
                />
              </label>
              <p>使用手机可访问的网址。留空使用环境配置或当前站点。手机开启镜头需要 HTTPS。</p>
              <button className="forest">保存设置</button>
            </form>
          </div>
        </Dialog>
      )}
    </div>
  )
}
