import { useCallback, useEffect, useRef, useState } from 'react'
import type { StillCaptureRef } from '../CameraPreview'

type Props = {
  cameraRef: StillCaptureRef
  selectionKey: string
  cameraRunning: boolean
}

function errorText(status: number, detail: string): string {
  if (detail === 'VTON_INFERENCE_FAILED')
    return '本机高清试穿生成失败，请稍后重试或检查 GPU 显存状态。'
  if (status === 503) return '本机 GPU 试穿服务尚未准备好，请启动门店试穿工作进程。'
  if (status === 413 || detail === 'IMAGE_TOO_LARGE') return '相机画面过大，请重新取景后再试。'
  if (status === 415 || detail === 'UNSUPPORTED_IMAGE') return '相机图片格式不受支持。'
  return '高清试穿生成失败，请重新开启镜头后重试。'
}

export function StorePhotoTryOn({ cameraRef, selectionKey, cameraRunning }: Props) {
  const [busy, setBusy] = useState(false)
  const [resultUrl, setResultUrl] = useState('')
  const [error, setError] = useState('')
  const requestRef = useRef<AbortController | null>(null)
  const resultUrlRef = useRef('')

  const clearResult = useCallback(() => {
    if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current)
    resultUrlRef.current = ''
    setResultUrl('')
  }, [])

  useEffect(() => {
    requestRef.current?.abort()
    requestRef.current = null
    setBusy(false)
    setError('')
    clearResult()
  }, [clearResult, selectionKey])

  useEffect(
    () => () => {
      requestRef.current?.abort()
      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current)
      resultUrlRef.current = ''
    },
    [],
  )

  async function generate() {
    const controls = cameraRef.current
    if (!controls || busy) return
    if (
      !window.confirm(
        '是否同意截取当前一帧，发送至门店电脑的本机 GPU 生成炭灰上衣示意图？仅本次处理，不保存照片。',
      )
    )
      return
    requestRef.current?.abort()
    const request = new AbortController()
    requestRef.current = request
    setBusy(true)
    setError('')
    clearResult()
    try {
      const still = await controls.capture()
      if (request.signal.aborted) return
      controls.stop()
      const response = await fetch('/tryon-worker/v1/try-on', {
        method: 'POST',
        body: still,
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
      }
    } catch (reason) {
      if (request.signal.aborted) return
      setError(reason instanceof Error ? reason.message : '高清试穿生成失败，请重试。')
    } finally {
      if (!request.signal.aborted) setBusy(false)
      if (requestRef.current === request) requestRef.current = null
    }
  }

  return (
    <section className="store-photo-tryon" aria-label="门店高清静态试穿">
      <div className="store-photo-tryon-heading">
        <div>
          <p className="eyebrow">HIGH DETAIL PREVIEW</p>
          <h3>高清静态试穿</h3>
          <p>从当前镜头取一帧，在门店电脑 GPU 上生成静态效果图。</p>
        </div>
        <button
          type="button"
          className="button button-dark"
          disabled={!cameraRunning || busy || !cameraRef.current}
          onClick={() => void generate()}
        >
          {busy ? '正在生成…' : resultUrl ? '重新生成' : '生成高清试穿图'}
        </button>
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
