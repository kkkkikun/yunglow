import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, ChevronRight, Camera } from 'lucide-react'
import { photoFor } from './shoots'
import { type Look } from './fitting/looks'
import { photos, type Item } from './collection'
export function Knit({ look }: { look: Look }) {
  const sample = look.sampleAsset ?? look.bottomAsset
  if (sample)
    return <img className="fabric" src={sample.preview} alt={sample.category + ' · 试穿样衣'} />
  const s = photoFor(look)
  return <img className="fabric" src={s.photo} alt={s.name + ' 实拍参考'} />
}
export function ProductImage({ item, look = item.look }: { item: Item; look?: Look }) {
  return (
    <img
      loading="lazy"
      className="fillArt"
      src={item.photo || photoFor(look).photo}
      alt={item.title}
    />
  )
}
export function Brand() {
  return <span role="img" aria-label="ERDOS CASHMERE" className="wordmark" />
}
export function Intro({ start }: { start: () => void }) {
  const [skip, set] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => set(true), 3600)
    return () => clearTimeout(t)
  }, [])
  return (
    <section className={'intro ' + (skip ? 'settled' : '')}>
      <div className="headline">
        <small>ERDOS / INNER MONGOLIA</small>
        <h1>CASHMERE</h1>
        <em>in motion.</em>
        <button className="forest" onClick={start}>
          开始试穿 <ArrowUpRight />
        </button>
      </div>
      <div className="scene3">
        {[1, 2, 0, 3].map((v, i) => (
          <div className={'pivot p' + i} key={v}>
            <div className="box3">
              {[0, 1, 2, 3, 4, 5].map((j) => (
                <div
                  className="face"
                  key={j}
                  style={j === 0 ? { backgroundImage: 'url(' + photos[v] + ')' } : {}}
                >
                  {j === 1 ? 'ERDOS' : ''}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="introFoot">
        <small>01 / 04 ━━━</small>
        {!skip ? (
          <button onClick={() => set(true)}>
            跳过动画 <ChevronRight />
          </button>
        ) : (
          <button onClick={() => (location.hash = 'shop')}>
            浏览系列 <ChevronRight />
          </button>
        )}
      </div>
    </section>
  )
}
export function Hero({
  open,
  tryIt,
  demo,
}: {
  demo: boolean
  open: (i: number) => void
  tryIt: (i: number) => void
}) {
  const [slide, set] = useState(0),
    [pause, hold] = useState(false)
  const titles = [
    '奶白翻领',
    '咖色拼条',
    '丝巾细节',
    '炭灰轻衫',
    '浅杏半拉链',
    '松绿短袖',
    '燕麦针织',
    '湖蓝日常',
  ]
  const start = useRef(0)
  useEffect(() => {
    if (pause || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const id = setInterval(() => {
      if (!document.hidden && scrollY < 80) set((x) => (x + 1) % photos.length)
    }, 6500)
    return () => clearInterval(id)
  }, [pause])
  return (
    <section
      className="hero"
      onTouchStart={(e) => {
        hold(true)
        start.current = e.touches[0].clientX
      }}
      onTouchEnd={(e) => {
        const dx = start.current - e.changedTouches[0].clientX
        if (Math.abs(dx) > 45)
          set((x) => (x + (dx > 0 ? 1 : photos.length - 1)) % photos.length)
        hold(false)
      }}
    >
      <button key={slide} className="heroImage" onClick={() => open(slide)}>
        <img src={photos[slide]} alt="" />
        <span>
          <small>CASHMERE EDIT</small>
          <strong>{titles[slide]}</strong>
        </span>
      </button>
      <button className="glass" onClick={() => (slide === 2 ? open(slide) : tryIt(slide))}>
        {!demo ? (
          '浏览商品'
        ) : slide === 2 ? (
          '查看配饰'
        ) : (
          <>
            <Camera />
            试穿
          </>
        )}
        <ArrowUpRight />
      </button>
      <button className="count" onClick={() => set((slide + 1) % photos.length)}>
        {String(slide + 1).padStart(2, '0')} / {String(photos.length).padStart(2, '0')}
      </button>
    </section>
  )
}
