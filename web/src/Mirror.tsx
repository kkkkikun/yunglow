import { useState, useRef, useEffect } from 'react'
import {
  Camera,
  Image,
  SwitchCamera,
  Heart,
  X,
  SlidersHorizontal,
  Shuffle,
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
} from 'lucide-react'
import { Knit, Brand } from './Pieces'
import { type Look, styleName } from './fitting/looks'
import { shoots, photoFor } from './shoots'
import { acceptedImages, localImage, frameBlob } from './fitting/media'
import { usePreview, type Source } from './fitting/usePreview'
import type { ReactNode } from 'react'
export default function Mirror({
  look,
  wear,
  leave,
  edit,
  save,
  buy,
  kept,
  qr,
  stage = false,
  notify,
}: {
  look: Look
  wear: (v: Look) => void
  leave: () => void
  edit?: () => void
  save?: () => void
  buy?: () => void
  kept?: boolean
  qr?: ReactNode
  stage?: boolean
  notify: (v: string) => void
}) {
  const [source, set] = useState<Source>('sample'),
    [rear, flip] = useState(false),
    [attempt, retry] = useState(0),
    [mini, fold] = useState(false)
  const { ref, status, error } = usePreview(source, attempt, look, rear)
  const file = useRef<HTMLInputElement>(null),
    y = useRef(0)
  const active = source !== 'sample'
  const ready = status === 'tracking' || status === 'manual' || status === 'waiting'
  useEffect(() => {
    if (stage) set('camera')
  }, [stage])
  useEffect(() => {
    if (!stage) return
    let timer: number
    function reset() {
      clearTimeout(timer)
      timer = window.setTimeout(leave, 90000)
    }
    reset()
    window.addEventListener('pointerdown', reset)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pointerdown', reset)
    }
  }, [stage, leave])
  useEffect(() => {
    if (!stage || status !== 'error') return
    const timer = window.setTimeout(leave, 3500)
    return () => clearTimeout(timer)
  }, [stage, status, leave])
  function open() {
    set('camera')
    retry((n) => n + 1)
  }
  async function capture() {
    if (!ref.current || !ready) return
    const url = URL.createObjectURL(await frameBlob(ref.current))
    const a = document.createElement('a')
    a.href = url
    a.download = 'ERDOS.png'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 15000)
  }
  const state =
    error ||
    {
      error: '镜头不可用',
      idle: '选择照片或开启镜头',
      waiting: '请让双肩和上身入镜',
      starting: '正在打开镜头',
      loading: '正在定位肩线',
      manual: '未定位到双肩，请换一张正面照片',
      tracking: '实拍叠加预览',
    }[status]
  const [detail, zoom] = useState(false)
  const current = photoFor(look),
    index = shoots.indexOf(current)
  const choose = (i: number) => {
    zoom(false)
    wear(shoots[(i + shoots.length) % shoots.length].look)
  }
  const strip = (
    <div className="photoRail">
      {shoots.map((s, i) => (
        <button
          key={s.id}
          aria-label={s.name}
          aria-pressed={current === s}
          onClick={() => choose(i)}
        >
          <img src={s.photo} alt="" />
        </button>
      ))}
    </div>
  )
  const x = useRef(0)
  const idle = !active && !stage
  return (
    <>
      {idle && (
        <section className="fittingRoom">
          <div
            className="portrait"
            onTouchStart={(e) => (x.current = e.touches[0].clientX)}
            onTouchEnd={(e) => {
              const d = x.current - e.changedTouches[0].clientX
              if (Math.abs(d) > 45) choose(index + (d > 0 ? 1 : -1))
            }}
          >
            <img
              key={current.id + String(detail)}
              src={detail ? current.detail : current.photo}
              alt={current.name + (detail ? '细节' : '')}
            />
            <button className="goHome" aria-label="返回" onClick={leave}>
              <ArrowLeft />
            </button>
            <div className="photoSwitch">
              <button aria-pressed={!detail} onClick={() => zoom(false)}>
                成衣
              </button>
              <button aria-pressed={detail} onClick={() => zoom(true)}>
                细节
              </button>
            </div>
            <div className="moves">
              <button aria-label="上一件" onClick={() => choose(index - 1)}>
                <ChevronLeft />
              </button>
              <button aria-label="下一件" onClick={() => choose(index + 1)}>
                <ChevronRight />
              </button>
            </div>
          </div>
          <div className="studioPaper">
            <div>
              <div className="folio">
                <small>ERDOS / LIVE TRY-ON</small>
                <small>0{index + 1} — 07</small>
              </div>
              <h1>
                Fitting <i>Room</i>
              </h1>
              <div className="chosen">
                <div>
                  <strong>{look.photoId ? styleName(look) : current.name}</strong>
                  <span>
                    {current.en} / {look.photoId ? '羊绒套头衫' : '固定参考款'}
                  </span>
                </div>
                <button aria-label="收藏方案" aria-pressed={kept} onClick={save}>
                  <Heart fill={kept ? 'currentColor' : 'none'} />
                </button>
              </div>
              {strip}
              <div className="startHere">
                <button onClick={open}>
                  <Camera />
                  实时镜头
                </button>
                <button onClick={() => file.current?.click()}>
                  <Image />
                  上传照片
                </button>
              </div>
              <p>正面入镜，露出双肩和腰部。照片仅在本机处理。</p>
              <div className="extras">
                <button onClick={edit}>
                  <SlidersHorizontal />
                  自定义款式
                </button>
                <button onClick={buy}>
                  直接购买
                  <ArrowUpRight />
                </button>
              </div>
            </div>
          </div>
        </section>
      )}
      <section
        hidden={idle}
        className={'liveView ' + (stage ? 'onsite ' : '') + (mini ? 'minimal' : '')}
      >
        <div className="liveBack" onClick={() => fold(!mini)}>
          {!ready && <Knit look={look} />}
          <canvas
            className="stream"
            ref={ref}
            style={{
              opacity: ready ? 1 : 0,
              objectFit: source === 'camera' ? 'cover' : 'contain',
            }}
          />
        </div>
        <div className="liveTop">
          {stage ? (
            <Brand />
          ) : (
            <button
              onClick={() => {
                set('sample')
                fold(false)
              }}
            >
              <X />
              退出
            </button>
          )}
          <span>{source === 'camera' && ready ? '● LIVE' : 'ERDOS'}</span>
          {stage ? (
            <button onClick={leave}>
              结束试穿 <X />
            </button>
          ) : (
            <button
              aria-label="切换摄像头"
              onClick={() => {
                flip(!rear)
                set('camera')
              }}
            >
              <SwitchCamera />
            </button>
          )}
        </div>
        <div className="lookTitle">
          <em>{current.en}</em>
          <span>{current.name}</span>
        </div>
        <div className="liveStatus">
          {state}
          {error && <button onClick={open}>重试</button>}
        </div>
        <input
          ref={file}
          hidden
          type="file"
          accept={acceptedImages}
          onChange={async (e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f)
              try {
                set(await localImage(f))
              } catch {
                notify('图片读取失败')
              }
          }}
        />
        <div className="sources">
          {stage ? (
            qr
          ) : (
            <>
              <button onClick={() => (source === 'camera' ? set('sample') : open())}>
                <Camera />
                {source === 'camera' ? '关闭镜头' : '实时镜头'}
              </button>
              <button onClick={() => file.current?.click()}>
                <Image />
                上传照片
              </button>
            </>
          )}
        </div>
        <div
          className="tray"
          onTouchStart={(e) => (y.current = e.touches[0].clientY)}
          onTouchEnd={(e) => {
            const d = e.changedTouches[0].clientY - y.current
            if (Math.abs(d) > 55) fold(d > 0)
          }}
        >
          <button className="handle" aria-label="收起或展开" onClick={() => fold(!mini)}>
            <ChevronDown />
          </button>
          <div className="tControls">
            <div className="liveChoice">
              {current.name}
              <button
                onClick={() =>
                  choose(index + 1 + Math.floor(Math.random() * (shoots.length - 1)))
                }
              >
                <Shuffle size={15} />
                随机试穿
              </button>
            </div>
            {strip}
            {!stage && (
              <button onClick={edit}>
                <SlidersHorizontal />
                自定义款式
              </button>
            )}
            <div className="tRow">
              {!stage && (
                <button onClick={save}>
                  <Heart fill={kept ? 'white' : 'none'} />
                  {kept ? '已收藏' : '收藏方案'}
                </button>
              )}
              {active && ready && (
                <button onClick={capture}>
                  <Camera />
                  拍照留念
                </button>
              )}
              {!stage && (
                <button className="forest" onClick={buy}>
                  直接购买
                </button>
              )}
            </div>
          </div>
        </div>
      </section>
    </>
  )
}
