import {
  ArrowDown,
  ArrowRight,
  BadgeCheck,
  ExternalLink,
  QrCode,
  Settings2,
  Sparkles,
} from 'lucide-react'
import { useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import Dialog from './Dialog'
import { colorName, styleName, type Look } from './looks'
import { originAddress, type MobileAddress } from './mobileAddress'
import Swatch from './Swatch'

type Props = {
  look: Look
  custom: string
  change: (value: string) => void
  exit: () => void
}

export default function ScreenShowcase({ look, custom, change, exit }: Props) {
  const [settings, setSettings] = useState(false)
  const [draft, setDraft] = useState(custom)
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
          <p className="showcase-kicker">
            <Sparkles /> 为自己，选一件羊绒
          </p>
          <h1>
            把喜欢的颜色
            <br />
            <span>穿成日常。</span>
          </h1>
          <p className="showcase-intro">
            从一件柔软开始。挑选喜欢的款式、颜色与细节，看看它穿在自己身上的样子。
          </p>
          <div className="showcase-steps" aria-label="手机定制步骤">
            <span>
              <b>01</b> 挑选款式
            </span>
            <i />
            <span>
              <b>02</b> 搭配颜色
            </span>
            <i />
            <span>
              <b>03</b> 在线试穿
            </span>
          </div>
          <div className="showcase-prompt">
            <ArrowDown />
            <span>用手机扫一扫，开启你的羊绒搭配</span>
          </div>
          <div className="showcase-footnote">
            <BadgeCheck /> 展示样衣 · 试穿效果示意
          </div>
        </div>

        <div className="showcase-visual">
          <div className="hero-disc" />
          <div className="hero-disc inner" />
          <div className="hero-product">
            <Swatch look={look} size={990} />
          </div>
          <div className="showcase-product-label">
            <span>THE CASHMERE EDIT · {colorName(look.color)}</span>
            <strong>{styleName(look)}</strong>
          </div>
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
                size={212}
                level="M"
                bgColor="#ffffff"
                fgColor="#294a3b"
                marginSize={3}
                title="扫描二维码，在手机上打开暖绒定制页"
              />
            ) : (
              <div className="qr-empty">
                <QrCode />
                <strong>设置手机访问地址</strong>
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
      </section>

      <footer className="showcase-footer">
        <span>鄂尔多斯 · 羊绒柔软好生活</span>
        <span>请连接同一 Wi-Fi · 离开后现场内容自动清除</span>
      </footer>

      {settings && (
        <MobileAddressDialog value={draft} close={() => setSettings(false)} save={save} />
      )}
    </main>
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
        二维码要使用手机能打开的电脑网址。手机和电脑连接同一 Wi-Fi，然后填写电脑可访问的 IP
        或域名。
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
            placeholder="https://电脑的访问地址"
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
