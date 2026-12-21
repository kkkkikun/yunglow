import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Camera, Settings2, X } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import type { Scene, Sku } from '../types'
import './store-display.css'

type DisplaySlide = {
  id: string
  image: string
  title: string
  kind: '商品实拍' | 'AI 灵感图'
  skuId?: string
}

export function StoreDisplay({
  skus,
  scenes,
  onStartTryOn,
  onExit,
  onSelectSku,
}: {
  skus: Array<Sku & { productName?: string }>
  scenes: Scene[]
  onStartTryOn: () => void
  onExit: () => void
  onSelectSku: (skuId: string) => void
}) {
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const slides = useMemo<DisplaySlide[]>(
    () =>
      [
        ...scenes.map((scene) => ({
          id: scene.scene_id,
          image: scene.image_url,
          title: scene.tags.join(' · ') || '羊绒灵感',
          kind: 'AI 灵感图' as const,
          skuId: scene.hotspots[0]?.sku_id,
        })),
        ...skus.map((sku) => ({
          id: sku.sku_id,
          image: sku.photo_url,
          title: `${sku.productName ?? '羊绒精选'} · ${sku.color_name}`,
          kind: '商品实拍' as const,
          skuId: sku.sku_id,
        })),
      ].filter((slide) => slide.image),
    [scenes, skus],
  )
  const current = slides[index % Math.max(slides.length, 1)]
  useEffect(() => {
    if (paused || slides.length < 2) return
    const timer = window.setInterval(
      () => setIndex((value) => (value + 1) % slides.length),
      8500,
    )
    return () => window.clearInterval(timer)
  }, [paused, slides.length])

  return (
    <main
      className="store-display"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <header className="store-display-header">
        <div className="store-display-brand">
          <span>Y</span>
          <strong>
            暖绒 <small>YUNGLOW</small>
          </strong>
        </div>
        <p>鄂尔多斯羊绒 · 为喜欢而定制</p>
        <button aria-label="退出大屏展示" onClick={onExit}>
          <X size={20} />
        </button>
      </header>
      <div className="store-display-word" aria-hidden="true">
        YUNGLOW
      </div>
      <section className="store-display-stage" aria-label="门店商品展示">
        {current ? (
          <>
            <img key={current.id} src={current.image} alt={current.title} />
            <div className="store-display-caption">
              <small>
                {current.kind} · {String((index % slides.length) + 1).padStart(2, '0')} /{' '}
                {String(slides.length).padStart(2, '0')}
              </small>
              <h1>{current.title}</h1>
            </div>
            <button
              className="store-display-next"
              aria-label="下一张"
              onClick={() => setIndex((index + 1) % slides.length)}
            >
              <ArrowRight />
            </button>
          </>
        ) : (
          <div className="store-display-empty">
            <Settings2 />
            <strong>正在准备商品展示</strong>
            <span>连接商品目录后，屏幕会展示商品与灵感图。</span>
          </div>
        )}
      </section>
      <footer className="store-display-footer">
        <button
          className="store-display-live"
          onClick={() => {
            if (current?.skuId) onSelectSku(current.skuId)
            onStartTryOn()
          }}
        >
          <Camera size={18} /> 现场实时试穿
        </button>
        <div className="store-display-message">
          <strong>扫码，在手机继续挑选</strong>
          <span>设计、试穿与演示订单均可在手机完成</span>
        </div>
        <div className="store-display-qr">
          <QRCodeSVG
            value={window.location.origin}
            size={86}
            bgColor="#fff"
            fgColor="#171714"
          />
        </div>
      </footer>
    </main>
  )
}
