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
  ArrowUpRight,
  ChevronDown,
  Hand,
  Home,
} from 'lucide-react'
import { Knit, Brand } from './Pieces'
import { type Look, styleName } from './fitting/looks'
import { shoots, photoFor } from './shoots'
import { acceptedImages, localImage, frameBlob } from './fitting/media'
import { usePreview, type GestureDirection, type Source } from './fitting/usePreview'
import { services } from './fitting/integrations'
import GarmentPicker from './fitting/GarmentPicker'
import { loadGarmentSamples, tryOnSelection, type GarmentSample } from './fitting/garments'
import './fitting/garments.css'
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
    [mini, fold] = useState(false),
    [gestureEnabled, toggleGesture] = useState(false)
  const gestureAction = useRef<(direction: GestureDirection) => void>(() => {})
  const { ref, status, error } = usePreview(
    source,
    attempt,
    look,
    rear,
    gestureEnabled,
    (direction) => gestureAction.current(direction),
  )
  const file = useRef<HTMLInputElement>(null),
    y = useRef(0)
  const [photoResult, setPhotoResult] = useState('')
  const [photoBusy, setPhotoBusy] = useState(false)
  const [photoMessage, setPhotoMessage] = useState('')
  const photoRequest = useRef<AbortController | null>(null)
  const active = source !== 'sample' || !!photoResult
  const ready = status === 'tracking' || status === 'manual' || status === 'waiting'
  useEffect(() => () => photoRequest.current?.abort(), [])
  useEffect(() => {
    if (!photoResult) return
    return () => URL.revokeObjectURL(photoResult)
  }, [photoResult])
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
  function toggleGestureMode() {
    if (gestureEnabled) {
      toggleGesture(false)
      return
    }
    toggleGesture(true)
    if (source !== 'camera') open()
  }
  async function importPhoto(file: File) {
    photoRequest.current?.abort()
    const request = new AbortController()
    photoRequest.current = request
    setPhotoResult('')
    setPhotoMessage('')
    setPhotoBusy(false)
    try {
      const image = await localImage(file)
      if (request.signal.aborted) return
      if (gestureEnabled) toggleGesture(false)
      set(image)
      if (!services.renderPhoto) {
        setPhotoMessage('照片已保留在本机。试穿生成服务接入后，上传照片会自动返回换装效果图。')
        return
      }
      setPhotoBusy(true)
      setPhotoMessage('正在生成换装效果…')
      const result = await services.renderPhoto(
        {
          consentedPhoto: await frameBlob(image),
          look,
          selection: {
            topId: sampleOutfit.top?.id ?? null,
            bottomId: sampleOutfit.bottom?.id ?? null,
          },
        },
        request.signal,
      )
      if (request.signal.aborted) return
      if (!result.type.startsWith('image/')) throw new Error('试穿服务返回的内容不是图片')
      setPhotoResult(URL.createObjectURL(result))
      setPhotoMessage('换装效果图已返回')
      set('sample')
    } catch (reason) {
      if (!request.signal.aborted)
        setPhotoMessage(reason instanceof Error ? reason.message : '照片处理失败，请重试')
    } finally {
      if (photoRequest.current === request) setPhotoBusy(false)
    }
  }
  function downloadPhotoResult() {
    if (!photoResult) return
    const link = document.createElement('a')
    link.href = photoResult
    link.download = 'YUNGLOW-try-on.png'
    link.click()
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
  const [samples, setSamples] = useState<GarmentSample[]>([])
  const [samplesLoading, setSamplesLoading] = useState(false)
  const [samplesError, setSamplesError] = useState('')
  const [samplesAttempt, setSamplesAttempt] = useState(0)
  const [pickerSlot, setPickerSlot] = useState<'top' | 'bottom' | '' | null>(null)
  const [sampleOutfit, setSampleOutfit] = useState<{
    top: GarmentSample | null
    bottom: GarmentSample | null
  }>({ top: null, bottom: null })
  const [selectedSample, setSelectedSample] = useState<GarmentSample | null>(null)
  useEffect(() => {
    let active = true
    setSamplesLoading(true)
    void loadGarmentSamples()
      .then((items) => {
        if (active) setSamples(items)
      })
      .catch((reason: unknown) => {
        if (active)
          setSamplesError(reason instanceof Error ? reason.message : '无法读取样衣目录')
      })
      .finally(() => {
        if (active) setSamplesLoading(false)
      })
    return () => {
      active = false
    }
  }, [samplesAttempt])
  const current = photoFor(look),
    index = shoots.indexOf(current)
  const gestureCandidates = samples.filter(
    (item) => item.randomizable && (!selectedSample || item.gender === selectedSample.gender),
  )
  const selectedCandidateIndex = selectedSample
    ? gestureCandidates.findIndex((item) => item.id === selectedSample.id)
    : -1
  const nextGestureSample = gestureCandidates.length
    ? gestureCandidates[(selectedCandidateIndex + 1) % gestureCandidates.length]
    : null
  const nextGestureLabel = nextGestureSample
    ? `${nextGestureSample.category} · ${nextGestureSample.design}款`
    : shoots[(index + 1 + shoots.length) % shoots.length].name
  const choose = (i: number) => {
    zoom(false)
    setSampleOutfit({ top: null, bottom: null })
    setSelectedSample(null)
    publishSamples(null, null)
    wear(shoots[(i + shoots.length) % shoots.length].look)
  }
  function publishSamples(top: GarmentSample | null, bottom: GarmentSample | null) {
    const selection = tryOnSelection(top, bottom)
    ;(
      window as Window & { YUNGLOW_TRYON_SELECTION?: typeof selection }
    ).YUNGLOW_TRYON_SELECTION = selection
    window.dispatchEvent(
      new CustomEvent('yunglow:tryon-selection-change', { detail: selection }),
    )
  }
  function activateSample(
    item: GarmentSample,
    next: { top: GarmentSample | null; bottom: GarmentSample | null },
  ) {
    setSampleOutfit(next)
    setSelectedSample(item)
    publishSamples(next.top, next.bottom)
    const top = next.top ?? (item.categoryId === 8 ? item : null)
    const shape: Look['shape'] = top
      ? top.categoryId === 2
        ? 'cardigan'
        : top.categoryId === 5
          ? 'vest'
          : top.categoryId === 3 || top.categoryId === 4
            ? 'halfzip'
            : 'crewneck'
      : look.shape
    const nextLook = {
      ...look,
      photoId: undefined,
      shape,
      cut: item.gender,
      color: item.colorHex,
      name: `${item.category} ${item.design}`.slice(0, 24),
      sampleAsset: top ?? undefined,
    }
    wear(nextLook)
    zoom(false)
  }
  function selectSample(item: GarmentSample) {
    if (samplesLoading) return
    const slot = pickerSlot
    const inferred = slot || ([6, 7].includes(item.categoryId) ? 'bottom' : 'top')
    const other = inferred === 'top' ? sampleOutfit.bottom : sampleOutfit.top
    const compatibleOther = other && other.gender === item.gender ? other : null
    activateSample(
      item,
      inferred === 'top'
        ? { top: item, bottom: compatibleOther }
        : { top: compatibleOther, bottom: item },
    )
    setPickerSlot(null)
  }
  function randomSampleOutfit() {
    if (!samples.length) {
      setSamplesError('样衣目录正在加载，请稍后再试。')
      return
    }
    const gender =
      look.cut === '男款' || look.cut === '女款'
        ? look.cut
        : Math.random() < 0.5
          ? '女款'
          : '男款'
    const eligible = samples.filter((item) => item.gender === gender && item.randomizable)
    const tops = eligible.filter((item) => [1, 2, 3, 4, 5].includes(item.categoryId))
    const bottoms = eligible.filter((item) => [6, 7].includes(item.categoryId))
    const sharedColors = [...new Set(tops.map((item) => item.colorCode))].filter((color) =>
      bottoms.some((item) => item.colorCode === color),
    )
    if (!sharedColors.length) {
      notify('当前没有可随机搭配的同色样衣')
      return
    }
    const color = sharedColors[Math.floor(Math.random() * sharedColors.length)]
    const topOptions = tops.filter((item) => item.colorCode === color)
    const bottomOptions = bottoms.filter((item) => item.colorCode === color)
    const top = topOptions[Math.floor(Math.random() * topOptions.length)]
    const bottom = bottomOptions[Math.floor(Math.random() * bottomOptions.length)]
    activateSample(top, { top, bottom })
    setPickerSlot(null)
  }
  gestureAction.current = (direction) => {
    if (samples.length) randomSampleOutfit()
    else choose(index + (direction === 'right' ? 1 : -1))
    notify(direction === 'right' ? '识别到右手抬起，已换一套' : '识别到左手抬起，已换一套')
  }
  function openSamplePicker(slot: 'top' | 'bottom' | '' = '') {
    setSamplesError('')
    setPickerSlot(slot)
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
  const sampleControls = (
    <section className="sample-wardrobe" aria-label="试衣样衣目录">
      <div className="sample-wardrobe-heading">
        <div>
          <strong>试衣样衣</strong>
          <span>{samplesLoading ? '正在读取衣物图片…' : '1000 件样衣 · 8 类 · 21 种颜色'}</span>
        </div>
        <button type="button" onClick={() => openSamplePicker()}>
          挑选衣服
        </button>
      </div>
      <div className="sample-wardrobe-actions">
        <button
          type="button"
          onClick={randomSampleOutfit}
          disabled={samplesLoading || !samples.length}
        >
          <Shuffle size={15} /> 随机搭配
        </button>
        <button type="button" onClick={toggleGestureMode} aria-pressed={gestureEnabled}>
          <Hand size={15} /> {gestureEnabled ? '关闭手势换装' : '开启手势换装'}
        </button>
        <button type="button" onClick={() => openSamplePicker('top')}>
          自选上装
        </button>
        <button type="button" onClick={() => openSamplePicker('bottom')}>
          自选下装
        </button>
      </div>
      {(sampleOutfit.top || sampleOutfit.bottom) && (
        <div className="sample-outfit-slots">
          {(['top', 'bottom'] as const).map((part) => {
            const item = sampleOutfit[part]
            return (
              <button key={part} type="button" onClick={() => openSamplePicker(part)}>
                {item ? <img src={item.preview} alt="" loading="lazy" /> : <span>＋</span>}
                <span>
                  {part === 'top' ? '上装' : '下装'} · {item ? item.category : '选择样衣'}
                </span>
              </button>
            )
          })}
        </div>
      )}
      {samplesError && (
        <p className="sample-wardrobe-error" role="status">
          {samplesError}{' '}
          <button
            type="button"
            onClick={() => {
              setSamplesError('')
              setSamplesAttempt((value) => value + 1)
            }}
          >
            重试
          </button>
        </p>
      )}
      {selectedSample && (
        <p className="sample-wardrobe-note">数据集样衣素材预览 · 真人适配效果由试穿模型提供</p>
      )}
      {gestureEnabled && (
        <p className="sample-wardrobe-note">面对镜头抬起左手或右手，即可更换一套衣服。</p>
      )}
      {photoMessage && (
        <p className="sample-wardrobe-note" role="status">
          {photoMessage}
        </p>
      )}
      {photoResult && (
        <div className="tryon-result-card">
          <img src={photoResult} alt="换装后的图片" />
          <button type="button" onClick={downloadPhotoResult}>
            下载换装图片
          </button>
        </div>
      )}
    </section>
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
            {sampleOutfit.top && sampleOutfit.bottom ? (
              <div className="sample-pair-image" aria-label="上装和下装搭配示意">
                <img
                  src={sampleOutfit.top.preview}
                  alt={`${sampleOutfit.top.category} ${sampleOutfit.top.design}`}
                />
                <img
                  src={sampleOutfit.bottom.preview}
                  alt={`${sampleOutfit.bottom.category} ${sampleOutfit.bottom.design}`}
                />
              </div>
            ) : selectedSample ? (
              <img
                className="garment-selected-image"
                key={selectedSample.id}
                src={selectedSample.preview}
                alt={`${selectedSample.category} ${selectedSample.design}`}
              />
            ) : (
              <img
                key={current.id + String(detail)}
                src={detail ? current.detail : current.photo}
                alt={current.name + (detail ? '细节' : '')}
              />
            )}
            <button className="goHome" aria-label="Home" title="Home" onClick={leave}>
              <Home />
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
                  <strong>
                    {selectedSample
                      ? `${selectedSample.category} · ${selectedSample.design}款`
                      : look.photoId
                        ? styleName(look)
                        : current.name}
                  </strong>
                  <span>
                    {selectedSample
                      ? `${selectedSample.gender} · ${selectedSample.color}`
                      : `${current.en} / ${look.photoId ? '羊绒套头衫' : '固定参考款'}`}
                  </span>
                </div>
                <button aria-label="收藏方案" aria-pressed={kept} onClick={save}>
                  <Heart fill={kept ? 'currentColor' : 'none'} />
                </button>
              </div>
              {strip}
              {sampleControls}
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
          {!ready && !photoResult && <Knit look={look} />}
          {photoResult && <img className="tryon-result" src={photoResult} alt="换装后的图片" />}
          <canvas
            className="stream"
            ref={ref}
            style={{
              opacity: ready && !photoResult ? 1 : 0,
              objectFit: 'contain',
              objectPosition: 'center',
            }}
          />
        </div>
        <div className="liveTop">
          {stage ? (
            <Brand />
          ) : (
            <button onClick={leave} aria-label="Home" title="Home">
              <Home />
              Home
            </button>
          )}
          <span>{source === 'camera' && ready ? '● LIVE' : 'ERDOS'}</span>
          {!stage && gestureEnabled && (
            <span className="gesture-next" role="status">
              下一件 · {nextGestureLabel}
            </span>
          )}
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
          <em>{selectedSample ? selectedSample.id : current.en}</em>
          <span>
            {selectedSample
              ? `${selectedSample.category} · ${selectedSample.design}款`
              : current.name}
          </span>
        </div>
        <div className="liveStatus">
          {photoMessage ||
            (photoBusy ? '正在生成换装效果…' : gestureEnabled ? '抬起一只手即可换装' : state)}
          {error && <button onClick={open}>重试</button>}
          {photoResult && <button onClick={downloadPhotoResult}>下载换装图片</button>}
        </div>
        <input
          ref={file}
          hidden
          type="file"
          accept={acceptedImages}
          onChange={async (e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void importPhoto(f)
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
                {photoBusy ? '正在换装…' : photoResult ? '更换照片' : '上传照片换装'}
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
              {selectedSample
                ? `${selectedSample.category} · ${selectedSample.design}款`
                : current.name}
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
              <div className="sample-live-actions">
                <button
                  type="button"
                  onClick={() => openSamplePicker()}
                  disabled={!samples.length}
                >
                  从 1000 件样衣中选择
                </button>
                <button
                  type="button"
                  onClick={randomSampleOutfit}
                  disabled={samplesLoading || !samples.length}
                >
                  <Shuffle size={15} /> 随机搭配
                </button>
                <button type="button" onClick={toggleGestureMode} aria-pressed={gestureEnabled}>
                  <Hand size={15} /> {gestureEnabled ? '关闭手势' : '手势换装'}
                </button>
              </div>
            )}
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
      {pickerSlot !== null && (
        <GarmentPicker
          samples={samples}
          selectedId={selectedSample?.id}
          slot={pickerSlot}
          close={() => setPickerSlot(null)}
          choose={selectSample}
          random={randomSampleOutfit}
        />
      )}
    </>
  )
}
