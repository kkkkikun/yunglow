import { HandSwipeDetector } from '../tryon/handSwipe'
import * as k from './knit'
import { useEffect, useRef, useState } from 'react'
import { drawFit, neutral, estimate, smooth, type Fit } from './fit'
import type { localTracker } from './pose'

export type Source = 'sample' | 'camera' | HTMLCanvasElement
export type GestureDirection = 'left' | 'right'
type View = 'idle' | 'starting' | 'loading' | 'tracking' | 'waiting' | 'manual' | 'error'

async function getTracker(mode: 'VIDEO' | 'IMAGE', signal: AbortSignal) {
  const load = new AbortController()
  const cancel = () => load.abort()
  signal.addEventListener('abort', cancel, { once: true })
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

export function usePreview(
  source: Source,
  attempt: number,
  look?: import('./looks').Look,
  rear = false,
  gestureEnabled = false,
  onGesture?: (direction: GestureDirection) => void,
  stage = false,
) {
  const overlay = useRef<{ layers: import('./knit').Layers; width: number } | null>(null)
  const refresh = useRef<() => void>(() => {})
  const gestureEnabledRef = useRef(gestureEnabled)
  const onGestureRef = useRef(onGesture)
  gestureEnabledRef.current = gestureEnabled
  onGestureRef.current = onGesture
  useEffect(() => {
    let alive = true
    overlay.current = null
    if (look)
      void (async () => {
        const layers = await k.makeLayers(look, 800)
        if (alive) {
          overlay.current = { layers, width: k.fitWidth(look) }
          refresh.current()
        }
      })().catch(() => {})
    return () => {
      alive = false
    }
  }, [look])
  const ref = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState<View>('idle')
  const [fps, setFps] = useState(0)
  const [error, setError] = useState('')

  useEffect(() => {
    const target = ref.current
    if (!target) return
    const context = target.getContext('2d')
    if (!context) return
    const canvas: HTMLCanvasElement = target
    const ctx: CanvasRenderingContext2D = context

    const request = new AbortController()
    const { signal } = request
    let model: Awaited<ReturnType<typeof localTracker>> | undefined
    let stream: MediaStream | undefined
    let video: HTMLVideoElement | undefined
    let frame = 0
    let inputFrame: number | undefined
    let previous = -1
    let lastFit = 0
    let fit: Fit | null = null
    let started = performance.now()
    let count = 0
    let tracking = false
    let gestureArmed = true
    // 大屏复用姿态模型的两个手腕点，避免并行再开一套镜头和推理。
    const wrists = [new HandSwipeDetector(), new HandSwipeDetector()]
    let lastSwipe = -Infinity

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
      ctx.clearRect(0, 0, canvas.width, canvas.height)
    }

    window.addEventListener('pagehide', stop, { signal })

    function fail(message: string) {
      if (signal.aborted) return
      stop()
      setError(message)
      setStatus('error')
    }

    function paint() {
      if (signal.aborted) return
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      if (source === 'sample') return
      if (source === 'camera') {
        if (!video || video.readyState < 2) return
        ctx.save()
        if (!rear) ctx.translate(canvas.width, 0)
        if (!rear) ctx.scale(-1, 1)
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
        ctx.restore()
      } else {
        ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
      }
      if (fit && overlay.current)
        drawFit(ctx, overlay.current.layers, fit, neutral, overlay.current.width)
    }
    refresh.current = paint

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
      setStatus(fit ? 'tracking' : 'manual')
      paint()
    }

    async function open() {
      if (!navigator.mediaDevices?.getUserMedia) {
        fail('请在 localhost 或可信的 HTTPS 页面打开相机')
        return
      }
      try {
        const input = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: rear ? 'environment' : 'user',
            width: { ideal: 1280 },
            height: { ideal: 960 },
            frameRate: { ideal: 30, max: 30 },
          },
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

        function schedule() {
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
                const landmarks = model.detectForVideo(player, now).landmarks[0]
                const pose = estimate(landmarks, canvas.width, canvas.height, !rear)
                if (stage) {
                  for (const [i, detector] of wrists.entries()) {
                    const point = landmarks?.[15 + i]
                    const hand = point && point.visibility > 0.55 ? { points: [point] } : null
                    const direction = detector.update(hand, !rear, now)
                    if (direction && now - lastSwipe > 850) {
                      lastSwipe = now
                      onGestureRef.current?.(direction)
                    }
                  }
                } else if (gestureEnabledRef.current && landmarks) {
                  const visible = (index: number) => (landmarks[index]?.visibility ?? 0) > 0.55
                  const leftRaised =
                    visible(15) && visible(11) && landmarks[15].y < landmarks[11].y - 0.08
                  const rightRaised =
                    visible(16) && visible(12) && landmarks[16].y < landmarks[12].y - 0.08
                  if (!leftRaised && !rightRaised) gestureArmed = true
                  else if (gestureArmed && (leftRaised || rightRaised)) {
                    gestureArmed = false
                    onGestureRef.current?.(leftRaised ? 'left' : 'right')
                  }
                }
                if (pose) {
                  fit = smooth(fit, pose)
                  lastFit = now
                  count += 1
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
                fail('姿态定位中断，请重新打开相机或选择照片')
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
          fail('本地姿态模型加载失败，请重试或使用照片预览')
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
  }, [source, attempt, rear, stage])

  return { ref, status, fps, error }
}
