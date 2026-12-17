import { useEffect, useRef, useState } from 'react'
import { estimate, defaultFit, drawFit, smooth, type Fit, type Adjust } from './fit'
import { makeLayers, fitWidth, type Layers } from './knit'
import type { Look } from './looks'
import type { localTracker } from './pose'

export type Source = 'sample' | 'camera' | HTMLCanvasElement
type View =
  'idle' | 'starting' | 'loading' | 'tracking' | 'align' | 'waiting' | 'manual' | 'error'
async function getTracker(mode: 'VIDEO' | 'IMAGE', signal: AbortSignal) {
  const load = new AbortController()
  const cancel = () => load.abort()
  signal.addEventListener('abort', cancel, { once: true })
  // 脚本或模型没有返回时，照片仍可手动对齐。迟到的实例由 localTracker 释放。
  const timeout = window.setTimeout(cancel, 8000)
  try {
    return await Promise.race([
      import('./pose').then((api) => api.localTracker(mode, load.signal)),
      new Promise<never>((_, reject) =>
        load.signal.addEventListener('abort', () => reject(new Error('姿态定位已取消')), {
          once: true,
        }),
      ),
    ])
  } finally {
    signal.removeEventListener('abort', cancel)
    window.clearTimeout(timeout)
  }
}

export function usePreview(look: Look, source: Source, adjust: Adjust, attempt: number) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState<View>('idle')
  const [fps, setFps] = useState(0)
  const [error, setError] = useState('')
  const [materialError, setMaterialError] = useState(false)
  const [updating, setUpdating] = useState(true)
  const drawing = useRef<{ layers: Layers; cut: number }>(null)
  const offset = useRef(adjust)
  const redraw = useRef<() => void>(() => {})

  useEffect(() => {
    offset.current = adjust
    redraw.current()
  }, [adjust])
  useEffect(() => {
    let active = true
    setUpdating(true)
    setMaterialError(false)
    void makeLayers(look)
      .then((layers) => {
        if (!active) return
        drawing.current = { layers, cut: fitWidth(look) }
        redraw.current()
        setUpdating(false)
      })
      .catch(() => {
        if (!active) return
        setMaterialError(true)
        setUpdating(false)
      })
    return () => {
      active = false
    }
  }, [look])

  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    const canvas = ctx.canvas
    const request = new AbortController()
    const { signal } = request
    let model: Awaited<ReturnType<typeof localTracker>> | undefined
    let stream: MediaStream | undefined
    let frame = 0
    let inputFrame: number | undefined
    let fit: Fit | null = null
    let lastFit = 0
    let video: HTMLVideoElement | undefined
    setFps(0)
    setError('')
    setStatus(source === 'sample' ? 'idle' : source === 'camera' ? 'starting' : 'loading')
    canvas.width = canvas.height = 1050
    function stop() {
      if (signal.aborted) return
      request.abort()
      cancelAnimationFrame(frame)
      if (inputFrame !== undefined) video?.cancelVideoFrameCallback?.(inputFrame)
      stream?.getTracks().forEach((track) => track.stop())
      if (video) video.srcObject = null
      model?.close()
      model = undefined
      redraw.current = () => {}
      ctx?.clearRect(0, 0, canvas.width, canvas.height)
    }
    window.addEventListener('pagehide', stop, { signal })
    function fail(message: string) {
      if (signal.aborted) return
      stop()
      setError(message)
      setStatus('error')
    }
    const paint = () => {
      if (signal.aborted) return
      const current = drawing.current
      const w = canvas.width,
        h = canvas.height
      ctx.clearRect(0, 0, w, h)
      if (source === 'sample') {
        if (current) ctx.drawImage(current.layers.flat, 0, 0, w, h)
        return
      }
      if (source === 'camera') {
        if (!video || video.readyState < 2) return
        ctx.save()
        ctx.translate(w, 0)
        ctx.scale(-1, 1)
        ctx.drawImage(video, 0, 0, w, h)
        ctx.restore()
      } else ctx.drawImage(source, 0, 0, w, h)
      if (current && fit) drawFit(ctx, current.layers, fit, offset.current, current.cut)
    }
    redraw.current = paint

    async function photo(img: HTMLCanvasElement) {
      canvas.width = img.width
      canvas.height = img.height
      paint()
      try {
        const detector = await getTracker('IMAGE', signal)
        if (signal.aborted) {
          detector.close()
          return
        }
        model = detector
        fit = estimate(model.detect(img).landmarks[0], canvas.width, canvas.height)
      } catch {
        if (signal.aborted) return
      } finally {
        model?.close()
        model = undefined
      }
      if (signal.aborted) return
      setStatus(fit ? 'align' : 'manual')
      fit ??= defaultFit(canvas.width, canvas.height)
      paint()
    }
    async function open() {
      if (!navigator.mediaDevices?.getUserMedia) {
        fail('请在 localhost 或可信的 HTTPS 页面打开相机')
        return
      }
      try {
        const input = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 720 } },
          audio: false,
        })
        if (signal.aborted) {
          input.getTracks().forEach((track) => track.stop())
          return
        }
        stream = input
        input
          .getVideoTracks()[0]
          ?.addEventListener('ended', () => fail('相机已断开，请重新开启'), { signal })
        const player = document.createElement('video')
        video = player
        player.muted = true
        player.playsInline = true
        player.srcObject = input
        await player.play()
        if (signal.aborted) return
        canvas.width = player.videoWidth
        canvas.height = player.videoHeight
        setStatus('loading')
        paint()
        let previous = -1
        let started = performance.now()
        let count = 0
        let tracking = false
        function schedule() {
          // 优先按解码帧回调推理，避免用显示器刷新率重复统计同一帧。
          if (typeof player.requestVideoFrameCallback === 'function')
            inputFrame = player.requestVideoFrameCallback(nextFrame)
          else frame = requestAnimationFrame(nextFrame)
        }
        function nextFrame() {
          if (signal.aborted) return
          if (player.readyState >= 2 && previous !== player.currentTime) {
            previous = player.currentTime
            if (canvas.width !== player.videoWidth || canvas.height !== player.videoHeight) {
              canvas.width = player.videoWidth
              canvas.height = player.videoHeight
              fit = null
            }
            const now = performance.now()
            if (model) {
              try {
                const pose = estimate(
                  model.detectForVideo(player, now).landmarks[0],
                  canvas.width,
                  canvas.height,
                  true,
                )
                if (pose) {
                  fit = smooth(fit, pose)
                  lastFit = now
                  count++
                } else if (now - lastFit > 180) fit = null
                if (tracking !== !!fit) {
                  tracking = !!fit
                  setStatus(tracking ? 'tracking' : 'waiting')
                }
                if (now - started >= 1000) {
                  setFps(Math.round((1000 * count) / (now - started)))
                  count = 0
                  started = now
                }
              } catch {
                fail('姿态跟踪中断，请重新打开相机或选择照片')
                return
              }
            }
            paint()
          }
          schedule()
        }
        nextFrame()
        try {
          const detector = await getTracker('VIDEO', signal)
          if (signal.aborted) {
            detector.close()
            return
          }
          model = detector
          started = performance.now()
          setStatus('waiting')
        } catch {
          fail('本地姿态模型加载失败，请重试或使用照片试穿')
        }
      } catch (reason) {
        fail(
          reason instanceof DOMException && reason.name === 'NotAllowedError'
            ? '相机权限未开启，可在浏览器中允许访问后重试'
            : '未能打开相机，请检查设备是否连接或被占用',
        )
      }
    }
    if (source === 'sample') paint()
    else if (source === 'camera') void open()
    else void photo(source)
    return stop
  }, [source, attempt])

  return { ref, status, fps, error, materialError, updating }
}
