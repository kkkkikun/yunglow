import { useCallback, useEffect, useRef, useState } from 'react'
export type StillCaptureRef = {
  current: { capture: () => Promise<Blob>; stop: () => void } | null
}
import { canSelectPhoto, canSubmitPhotoTryOn } from './photoTryOnGate'

type Props = {
  cameraRef: StillCaptureRef
  selectionKey: string
  cameraRunning: boolean
}

function errorText(status: number, detail: string): string {
  if (detail === 'WORKER_NOT_CONFIGURED')
    return '门店高清试穿工作进程尚未配置访问令牌，入口保持关闭，请联系管理员完成配置。'
  if (status === 401 || detail === 'WORKER_UNAUTHORIZED')
    return '门店高清试穿工作进程未授权：请检查反向代理注入的访问令牌配置。'
  if (detail === 'VTON_INFERENCE_FAILED')
    return '本机高清试穿生成失败，请稍后重试或检查 GPU 显存状态。'
  if (status === 503) return '本机 GPU 试穿服务尚未准备好，请启动门店试穿工作进程。'
  if (status === 413 || detail === 'IMAGE_TOO_LARGE') return '相机画面过大，请重新取景后再试。'
  if (status === 415 || detail === 'UNSUPPORTED_IMAGE') return '相机图片格式不受支持。'
  return '高清试穿生成失败，请重新开启镜头后重试。'
}

export function StorePhotoTryOn({ cameraRef, selectionKey, cameraRunning }: Props) {
  const [busy, setBusy] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [resultUrl, setResultUrl] = useState('')
  const [photoUrl, setPhotoUrl] = useState('')
  const [consent, setConsent] = useState(false)
  const [error, setError] = useState('')
  const requestRef = useRef<AbortController | null>(null)
  const resultUrlRef = useRef('')
  const photoUrlRef = useRef('')
  const photoBlobRef = useRef<Blob | null>(null)

  const clearResult = useCallback(() => {
    if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current)
    resultUrlRef.current = ''
    setResultUrl('')
  }, [])

  const clearPhoto = useCallback(() => {
    if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current)
    photoUrlRef.current = ''
    photoBlobRef.current = null
    setPhotoUrl('')
    setConsent(false)
  }, [])

  useEffect(() => {
    requestRef.current?.abort()
    requestRef.current = null
    setBusy(false)
    setSelecting(false)
    setError('')
    clearResult()
    clearPhoto()
  }, [clearPhoto, clearResult, selectionKey])

  useEffect(
    () => () => {
      requestRef.current?.abort()
      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current)
      if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current)
      resultUrlRef.current = ''
      photoUrlRef.current = ''
    },
    [],
  )

  async function selectPhoto() {
    const controls = cameraRef.current
    if (!controls || !canSelectPhoto({ cameraRunning, busy: busy || selecting })) return
    setSelecting(true)
    setError('')
    clearResult()
    try {
      const still = await controls.capture()
      if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current)
      photoBlobRef.current = still
      const url = URL.createObjectURL(still)
      photoUrlRef.current = url
      setPhotoUrl(url)
      setConsent(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '照片选取失败，请重试。')
    } finally {
      setSelecting(false)
    }
  }

  async function generate() {
    const blob = photoBlobRef.current
    if (!blob || !canSubmitPhotoTryOn({ hasPhoto: true, consentChecked: consent, busy })) return
    const controls = cameraRef.current
    requestRef.current?.abort()
    const request = new AbortController()
    requestRef.current = request
    setBusy(true)
    setError('')
    clearResult()
    try {
      controls?.stop()
      const response = await fetch('/tryon-worker/v1/try-on', {
        method: 'POST',
        body: blob,
        signal: request.signal,
        cache: 'no-store',
      })
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { detail?: unknown }
        throw new Error(
          errorText(response.status, typeof payload.detail === 'string' ? payload.detail : ''),
        )
      }
      const image = await response.blob()
      if (!image.type.startsWith('image/')) throw new Error('生成结果格式无效。')
      if (!request.signal.aborted) {
        const url = URL.createObjectURL(image)
        resultUrlRef.current = url
        setResultUrl(url)
        clearPhoto()
      }
    } catch (reason) {
      if (request.signal.aborted) return
      setError(reason instanceof Error ? reason.message : '高清试穿生成失败，请重试。')
    } finally {
      if (!request.signal.aborted) setBusy(false)
      if (requestRef.current === request) requestRef.current = null
    }
  }

  const canSubmit = canSubmitPhotoTryOn({
    hasPhoto: Boolean(photoUrl),
    consentChecked: consent,
    busy,
  })

  return (
    <section className="store-photo-tryon" aria-label="门店高清静态试穿">
      <div className="store-photo-tryon-heading">
        <div>
          <p className="eyebrow">HIGH DETAIL PREVIEW</p>
          <h3>高清静态试穿</h3>
          <p>
            先选择当前画面中的一张照片预览，确认并单独同意后，才会在门店电脑 GPU
            上生成静态效果图。未点击生成前，照片不会发送。
          </p>
        </div>
        <button
          type="button"
          className="button button-dark"
          disabled={
            !canSelectPhoto({ cameraRunning, busy: busy || selecting }) || !cameraRef.current
          }
          onClick={() => void selectPhoto()}
        >
          {selecting ? '正在取景…' : photoUrl ? '重新选择照片' : '选择当前画面照片'}
        </button>
      </div>
      <div className="store-photo-tryon-notice">
        <p>
          <strong>接收方：</strong>门店电脑本机工作进程（经同源代理转发至本机服务）。
        </p>
        <p>
          <strong>用途：</strong>仅生成本次高清静态试穿示意图，不用于其他目的。
        </p>
        <p>
          <strong>保留与删除：</strong>
          照片仅在当前请求内存中处理，不写入文件；结果只保留在当前页面，取消选择或离开页面即清除预览与结果。
        </p>
      </div>
      {photoUrl && (
        <figure className="store-photo-tryon-result">
          <img src={photoUrl} alt="所选照片预览，尚未发送" />
          <figcaption>照片预览 · 点击生成前不会发送到工作进程</figcaption>
        </figure>
      )}
      <div className="store-photo-tryon-consent">
        <label>
          <input
            type="checkbox"
            checked={consent}
            disabled={!photoUrl || busy}
            onChange={(event) => setConsent(event.target.checked)}
          />
          <span>
            我同意将所选单张照片发送到门店电脑本机工作进程，仅用于生成本次高清试穿示意图。
          </span>
        </label>
        <div className="store-photo-tryon-actions">
          <button
            type="button"
            className="button button-dark"
            disabled={!canSubmit}
            onClick={() => void generate()}
          >
            {busy ? '正在生成…' : resultUrl ? '重新生成' : '生成高清试穿图'}
          </button>
          {photoUrl && (
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => {
                clearPhoto()
                setError('')
              }}
            >
              取消选择（不发送）
            </button>
          )}
        </div>
      </div>
      {busy && (
        <p className="store-photo-tryon-status" role="status">
          正在本机生成，请稍候。实时镜头已暂停以释放 GPU。
        </p>
      )}
      {error && (
        <p className="store-photo-tryon-error" role="alert">
          {error}
        </p>
      )}
      {resultUrl && (
        <figure className="store-photo-tryon-result">
          <img src={resultUrl} alt="AI 生成的静态试穿效果" />
          <figcaption>AI 高清试穿示意 · 门店本机生成</figcaption>
        </figure>
      )}
    </section>
  )
}
