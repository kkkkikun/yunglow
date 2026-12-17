import {
  CameraOff,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Share2,
  Video,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { type Look, colorName, styleName } from './fitting/looks'
import { acceptedImages, localImage } from './fitting/media'
import { usePreview, type Source } from './fitting/usePreview'

type Props = {
  look: Look
  step: (delta: number) => void
  notify: (text: string) => void
  onFinish?: () => void
  videoRequest?: number
}

export default function CameraPreview({
  look,
  step,
  notify,
  onFinish,
  videoRequest = 0,
}: Props) {
  const [source, setSource] = useState<Source>('sample')
  const [expanded, setExpanded] = useState(false)
  const [pending, setPending] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const operation = useRef({ id: 0 })
  const { ref, status, error, fps } = usePreview(source, attempt)
  const sample = source === 'sample'
  const camera = source === 'camera'
  const photo = !sample && !camera
  const loading = status === 'starting' || status === 'loading' || pending
  const label = sample ? '商品素材待接入' : photo ? '照片预览' : '实时镜像'

  useEffect(() => {
    const work = operation.current
    const leave = () => {
      operation.current.id++
      setSource('sample')
      setPending(false)
      setExpanded(false)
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

  useEffect(() => {
    if (videoRequest > 0) changeSource('camera')
  }, [videoRequest])

  function changeSource(next: Source) {
    operation.current.id++
    setPending(false)
    setSource(next)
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
          const file = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          if (file) void choosePhoto(file)
        }}
      />
      <div className="studio">
        <canvas
          ref={ref}
          role="img"
          aria-label={label + '，' + styleName(look) + '，' + colorName(look.color)}
        />
      </div>
      {sample && (
        <div className="sample-surface">
          <div className="sample-surface-rule">
            <span>YUNGLOW · CASHMERE STUDIO</span>
            <span>ORDOS / INNER MONGOLIA</span>
          </div>
          <div className="sample-surface-copy">
            <span className="sample-index">暖城羊绒 · 01</span>
            <h2>试穿，从一件柔软开始。</h2>
            <p>上传照片或开启镜头。商品实拍与真实试穿模型接入后，将在此呈现上身效果。</p>
          </div>
          <div className="sample-surface-footer">
            <span>商品照片待接入</span>
            <span>REAL MATERIAL · REAL FITTING</span>
          </div>
        </div>
      )}
      <div className="view-bar">
        <span className="view-label">
          <i />
          {label}
          {status === 'tracking' && ' · 姿态 ' + fps + ' FPS'}
        </span>
        <div className="tools">
          <button
            className="tool"
            title="接入真实商品与试穿模型后可分享"
            aria-label="分享试穿海报"
            disabled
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
      {loading && (
        <div className="mirror-message" role="status">
          <LoaderCircle className="spin" />
          {pending
            ? '正在处理图片…'
            : status === 'starting'
              ? '正在打开相机…'
              : '正在定位肩部…'}
        </div>
      )}
      {!sample && !loading && !error && (
        <div className="tryon-pending" role="status">
          <span>
            {status === 'tracking' ? '姿态定位已连接' : photo ? '照片已载入' : '等待人物入镜'}
          </span>
          <strong>商品试穿模型待接入</strong>
        </div>
      )}
      {error && (
        <div className="mirror-message" role="status">
          {error}
          <button className="link" onClick={() => setAttempt((value) => value + 1)}>
            重新开启
          </button>
        </div>
      )}
      <div className="media-options">
        {status === 'waiting' && (
          <span role="status" className="tuning">
            请面对镜头，让双肩和上身入镜
          </span>
        )}
        <div className="source-controls">
          {camera ? (
            <>
              {upload}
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
    </section>
  )
}
