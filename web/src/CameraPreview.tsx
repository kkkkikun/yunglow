import {
  CameraOff,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCcw,
  Share2,
  Video,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { type Look, colorName, details, styleName } from './fitting/looks'
import { neutral, type Adjust } from './fitting/fit'
import { acceptedImages, frameBlob, localImage } from './fitting/media'
import { usePreview, type Source } from './fitting/usePreview'
import Recorder from './fitting/Recorder'
import Dialog from './fitting/Dialog'
import { TryOnPosterShare } from './share/TryOnPosterShare'
import type { PosterInput } from './share/poster'

type Props = {
  look: Look
  step: (delta: number) => void
  notify: (text: string) => void
  onFinish?: () => void
}
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

export default function CameraPreview({ look, step, notify, onFinish }: Props) {
  const [source, setSource] = useState<Source>('sample')
  const [adjust, setAdjust] = useState<Adjust>(neutral)
  const [expanded, setExpanded] = useState(false)
  const [poster, setPoster] = useState<PosterInput | null>(null)
  const [pending, setPending] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const operation = useRef({ id: 0 })
  const drag = useRef<{ id: number; x: number; y: number; start: Adjust } | null>(null)
  const { ref, status, error, fps, updating, materialError } = usePreview(
    look,
    source,
    adjust,
    attempt,
  )
  const sample = source === 'sample'
  const camera = source === 'camera'
  const photo = !sample && !camera
  const canArrange = photo && (status === 'align' || status === 'manual')
  const loading = status === 'starting' || status === 'loading' || pending
  const label = sample ? '样衣预览' : photo ? '照片试穿' : '实时试穿'

  useEffect(() => {
    const work = operation.current
    const leave = () => {
      operation.current.id++
      setSource('sample')
      setPending(false)
      setExpanded(false)
      setPoster(null)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) setExpanded(false)
    }
    window.addEventListener('pagehide', leave)
    document.addEventListener('keydown', escape)
    return () => {
      work.id++
      window.removeEventListener('pagehide', leave)
      document.removeEventListener('keydown', escape)
    }
  }, [])

  function changeSource(next: Source) {
    operation.current.id++
    setPoster(null)
    setPending(false)
    setSource(next)
    setAdjust(neutral)
    drag.current = null
  }
  async function choosePhoto(file: File) {
    const id = ++operation.current.id
    setPending(true)
    try {
      const image = await localImage(file)
      if (operation.current.id === id) changeSource(image)
    } catch (reason) {
      if (operation.current.id === id)
        notify(reason instanceof Error ? reason.message : '照片无法读取')
    } finally {
      if (operation.current.id === id) setPending(false)
    }
  }
  async function share() {
    const canvas = ref.current
    if (!canvas) return
    const id = ++operation.current.id
    setPending(true)
    try {
      const frame = await frameBlob(canvas)
      if (id === operation.current.id)
        setPoster({
          frame,
          productName: styleName(look),
          colorName: colorName(look.color),
          craftName: details(look),
          brandLabel: 'YUNGLOW   暖绒',
          testMaterial: true,
        })
    } catch {
      if (id === operation.current.id) notify('本机生成图片失败，请重试')
    } finally {
      if (id === operation.current.id) setPending(false)
    }
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    const action = drag.current
    if (!action || action.id !== e.pointerId || !canArrange) return
    const canvas = e.currentTarget
    const scale = Math.min(
      canvas.clientWidth / canvas.width,
      canvas.clientHeight / canvas.height,
    )
    setAdjust({
      ...action.start,
      x: clamp(action.start.x + (e.clientX - action.x) / (canvas.width * scale), -0.8, 0.8),
      y: clamp(action.start.y + (e.clientY - action.y) / (canvas.height * scale), -0.8, 0.8),
    })
  }
  const zoom = (amount: number) =>
    setAdjust((a) => ({ ...a, scale: clamp(a.scale + amount, 0.25, 2.6) }))
  const upload = (
    <button className="media-action" onClick={() => input.current?.click()}>
      <ImagePlus />
      {photo ? '更换照片' : '上传照片'}
    </button>
  )
  const live = (
    <button className="media-action" onClick={() => changeSource('camera')}>
      <Video />
      实时录像
    </button>
  )
  return (
    <section
      aria-label="试穿预览"
      className={'mirror ' + (expanded ? 'expanded ' : '') + (sample ? 'sample' : 'personal')}
    >
      <input
        type="file"
        ref={input}
        aria-label="上传试穿照片"
        hidden
        accept={acceptedImages}
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void choosePhoto(file)
        }}
      />
      <div className="studio">
        <canvas
          ref={ref}
          role="img"
          aria-label={label + '，' + styleName(look) + '，' + colorName(look.color)}
          className={canArrange ? 'adjustable' : ''}
          onPointerDown={(e) => {
            if (!canArrange) return
            drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, start: adjust }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onLostPointerCapture={() => {
            drag.current = null
          }}
          onPointerMove={move}
          tabIndex={canArrange ? 0 : undefined}
          onKeyDown={(e) => {
            if (
              !canArrange ||
              !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)
            )
              return
            e.preventDefault()
            setAdjust((a) => ({
              ...a,
              x: clamp(
                a.x + (e.key === 'ArrowLeft' ? -0.02 : e.key === 'ArrowRight' ? 0.02 : 0),
                -0.8,
                0.8,
              ),
              y: clamp(
                a.y + (e.key === 'ArrowUp' ? -0.02 : e.key === 'ArrowDown' ? 0.02 : 0),
                -0.8,
                0.8,
              ),
            }))
          }}
        />
      </div>
      <div className="view-bar">
        <span className="view-label">
          <i />
          {label}
          {status === 'tracking' && ' · ' + fps + ' FPS'}
        </span>
        <div className="tools">
          <button
            className="tool"
            title="分享海报"
            aria-label="分享海报"
            disabled={
              loading || updating || materialError || status === 'error' || status === 'waiting'
            }
            onClick={() => void share()}
          >
            <Share2 />
          </button>
          <button
            className="tool"
            aria-label={expanded ? '退出放大' : '放大预览'}
            title={expanded ? '退出放大' : '放大预览'}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <Minimize2 /> : <Maximize2 />}
          </button>
        </div>
      </div>
      {(sample || expanded) && (
        <>
          <button className="step prev" aria-label="上一款" onClick={() => step(-1)}>
            <ChevronLeft />
          </button>
          <button className="step next" aria-label="下一款" onClick={() => step(1)}>
            <ChevronRight />
          </button>
        </>
      )}
      {(loading || error || materialError) && (
        <div className="mirror-message" role="status">
          {loading && <LoaderCircle className="spin" />}
          {materialError
            ? '衣片读取失败，请刷新重试'
            : error ||
              (pending
                ? '正在处理图片…'
                : status === 'starting'
                  ? '正在打开相机…'
                  : '正在本机定位肩线…')}
          {error && (
            <button className="link" onClick={() => setAttempt((t) => t + 1)}>
              重新开启
            </button>
          )}
        </div>
      )}
      <div className="media-options">
        {canArrange && (
          <div className="tuning">
            <span>{status === 'manual' ? '未识别到肩线，拖动对齐' : '拖动衣片调整'}</span>
            <button className="tool" aria-label="缩小衣片" onClick={() => zoom(-0.08)}>
              <Minus />
            </button>
            <button className="tool" aria-label="复位衣片" onClick={() => setAdjust(neutral)}>
              <RotateCcw />
            </button>
            <button className="tool" aria-label="放大衣片" onClick={() => zoom(0.08)}>
              <Plus />
            </button>
          </div>
        )}
        {status === 'waiting' && (
          <span role="status" className="tuning">
            请面对镜头，让双肩和上身入镜
          </span>
        )}
        <div className="source-controls">
          {camera ? (
            <>
              {status === 'tracking' || status === 'waiting' ? (
                <Recorder canvas={ref} onError={notify} />
              ) : (
                upload
              )}
              <button
                className="media-action"
                onClick={() => {
                  changeSource('sample')
                  onFinish?.()
                }}
              >
                <CameraOff />
                {onFinish ? '结束体验' : '关闭相机'}
              </button>
            </>
          ) : (
            <>
              {upload}
              {live}
              {photo && (
                <button
                  className="tool"
                  aria-label="移除照片"
                  title="移除照片"
                  onClick={() => changeSource('sample')}
                >
                  <X />
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {poster && (
        <Dialog title="试穿海报" close={() => setPoster(null)}>
          <TryOnPosterShare input={poster} />
        </Dialog>
      )}
    </section>
  )
}
