import { Camera, CameraOff, LoaderCircle, ShieldCheck } from 'lucide-react'
import type { ReactNode } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { FilesetResolver, PoseLandmarker, HandLandmarker } from '@mediapipe/tasks-vision'
import type { PoseFrame } from './tryon/garment'
import { alignHands, type Hand } from './tryon/hands'
import { HandSwipeDetector, type HandSwipeDirection } from './tryon/handSwipe'
import { PoseSmoother } from './tryon/oneEuro'

export type SnapshotRef = {
  current: ((frame: PoseFrame, video: HTMLVideoElement) => void) | null
}

export type StillCaptureRef = {
  current: { capture: () => Promise<Blob>; stop: () => void } | null
}

type Props = {
  onRunningChange?: (running: boolean) => void
  onFinish?: () => void
  onPoseFrame?: (frame: PoseFrame | null) => void
  onHandGesture?: (direction: HandSwipeDirection) => void
  // 仅在用户请求合成时读取下一次识别所用的视频帧，不持续转交相机流。
  snapshotRef?: SnapshotRef
  stillCaptureRef?: StillCaptureRef
  overlay?: ReactNode
}
type Status = 'idle' | 'starting' | 'running' | 'denied' | 'error'

export default function CameraPreview({
  onRunningChange,
  onFinish,
  onPoseFrame,
  onHandGesture,
  snapshotRef,
  stillCaptureRef,
  overlay,
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const landmarkerRef = useRef<PoseLandmarker | null>(null)
  const handRef = useRef<HandLandmarker | null>(null)
  const [handStatus, setHandStatus] = useState('手部加载中')
  const handInterval = useRef(65)
  const cameraGeneration = useRef(0)
  const frameRef = useRef<number | null>(null)
  const onPoseFrameRef = useRef(onPoseFrame)
  onPoseFrameRef.current = onPoseFrame
  const onHandGestureRef = useRef(onHandGesture)
  onHandGestureRef.current = onHandGesture
  const [status, setStatus] = useState<Status>('idle')
  const [fps, setFps] = useState(0)
  const [medianMs, setMedianMs] = useState(0)
  const [delegate, setDelegate] = useState<'GPU' | 'CPU'>('CPU')
  const [smoothPose, setSmoothPose] = useState(true)
  const [showPosePoints, setShowPosePoints] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (status !== 'running') return
    let frames = 0
    const durations: number[] = []
    let lastReport = performance.now()
    let lastVideoTime = -1
    let lastHands = -Infinity
    let seenAt = -Infinity
    let hands: Hand[] = []
    const smoother = new PoseSmoother()
    const swipeDetector = new HandSwipeDetector()
    const draw = () => {
      const video = videoRef.current
      const canvas = canvasRef.current
      const landmarker = landmarkerRef.current
      if (!video || !canvas || !landmarker) return

      if (
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.currentTime !== lastVideoTime
      ) {
        lastVideoTime = video.currentTime
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
        const context = canvas.getContext('2d')
        if (context) {
          context.clearRect(0, 0, canvas.width, canvas.height)
          const inferenceStart = performance.now()
          const result = landmarker.detectForVideo(video, inferenceStart)
          const detector = handRef.current
          if (detector && inferenceStart - lastHands >= handInterval.current) {
            lastHands = inferenceStart
            try {
              const found = detector.detectForVideo(video, inferenceStart)
              if (found.landmarks.length) seenAt = inferenceStart
              if (
                found.landmarks.length ||
                inferenceStart - seenAt > handInterval.current * 2.2
              )
                hands = found.landmarks.map((points, i) => ({
                  points,
                  label: found.handedness[i]?.[0]?.categoryName,
                }))
            } catch {
              hands = []
              handRef.current = null
              detector.close()
              setHandStatus('仅姿态定位')
            }
          }
          durations.push(performance.now() - inferenceStart)
          if (durations.length > 120) durations.shift()
          const points = result.landmarks[0]
          const timestamp = performance.now()
          const rawFrame: PoseFrame = {
            timestamp,
            width: video.videoWidth,
            height: video.videoHeight,
            mirrored: true,
            landmarks:
              points?.map(({ x, y, z, visibility }) => ({ x, y, z, visibility })) ?? [],
          }
          const frame = alignHands(smoothPose ? smoother.filter(rawFrame) : rawFrame, hands)
          const gesture = swipeDetector.update(hands[0] ?? null, true, timestamp)
          if (gesture) onHandGestureRef.current?.(gesture)
          if (detector && handRef.current)
            setHandStatus(frame.hands?.length ? '手腕已定位' : '手部待识别')
          onPoseFrameRef.current?.(frame)
          snapshotRef?.current?.(frame, video)
          if (points && showPosePoints) {
            context.fillStyle = '#ffffff'
            for (const point of frame.landmarks) {
              context.beginPath()
              context.arc(point.x * canvas.width, point.y * canvas.height, 4, 0, Math.PI * 2)
              context.fill()
            }
          }
          if (points) frames += 1
        }
      }
      const now = performance.now()
      if (now - lastReport >= 1000) {
        setFps(frames)
        const ordered = [...durations].sort((a, b) => a - b)
        setMedianMs(
          ordered.length ? Number(ordered[Math.floor(ordered.length / 2)].toFixed(1)) : 0,
        )
        frames = 0
        lastReport = now
      }
      frameRef.current = requestAnimationFrame(draw)
    }
    frameRef.current = requestAnimationFrame(draw)
    return () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
      swipeDetector.reset()
    }
  }, [status, snapshotRef, smoothPose, showPosePoints])

  useEffect(() => {
    onRunningChange?.(status === 'running')
  }, [onRunningChange, status])

  const releaseCamera = useCallback(() => {
    cameraGeneration.current += 1
    onPoseFrameRef.current?.(null)
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    frameRef.current = null
    handRef.current?.close()
    handRef.current = null
    landmarkerRef.current?.close()
    landmarkerRef.current = null
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    if (stillCaptureRef) stillCaptureRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    const canvas = canvasRef.current
    if (canvas) canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
  }, [stillCaptureRef])

  const stopCamera = useCallback(() => {
    releaseCamera()
    setFps(0)
    setMedianMs(0)
    setStatus('idle')
  }, [releaseCamera])

  async function startCamera() {
    const generation = ++cameraGeneration.current
    setMessage('')
    setStatus('starting')
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('当前页面无法访问相机，请使用 localhost 或可信 HTTPS 地址。')
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      })
      if (generation !== cameraGeneration.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      streamRef.current = stream
      const video = videoRef.current
      if (!video) throw new Error('相机预览初始化失败。')
      video.srcObject = stream
      await video.play()
      if (generation !== cameraGeneration.current) return
      if (stillCaptureRef) {
        stillCaptureRef.current = {
          capture: async () => {
            const currentVideo = videoRef.current
            if (
              !currentVideo ||
              currentVideo.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
              currentVideo.videoWidth < 1 ||
              currentVideo.videoHeight < 1
            ) {
              throw new Error('相机画面尚未就绪，请稍后重试。')
            }
            const still = document.createElement('canvas')
            still.width = currentVideo.videoWidth
            still.height = currentVideo.videoHeight
            const context = still.getContext('2d')
            if (!context) throw new Error('无法读取当前相机画面。')
            context.drawImage(currentVideo, 0, 0)
            const blob = await new Promise<Blob | null>((resolve) =>
              still.toBlob(resolve, 'image/jpeg', 0.92),
            )
            still.width = 0
            still.height = 0
            if (!blob) throw new Error('相机画面转换失败。')
            return blob
          },
          stop: stopCamera,
        }
      }
      const vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm')
      if (generation !== cameraGeneration.current) return
      let landmarker: PoseLandmarker
      let selectedDelegate: 'GPU' | 'CPU' = 'CPU'
      const probeCanvas = document.createElement('canvas')
      const gpuContext = probeCanvas.getContext('webgl2')
      gpuContext?.getExtension('WEBGL_lose_context')?.loseContext()
      if (gpuContext) {
        try {
          landmarker = await PoseLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: '/models/pose_landmarker_lite.task',
              delegate: 'GPU',
            },
            runningMode: 'VIDEO',
            numPoses: 1,
          })
          selectedDelegate = 'GPU'
        } catch {
          landmarker = await PoseLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: '/models/pose_landmarker_lite.task',
              delegate: 'CPU',
            },
            runningMode: 'VIDEO',
            numPoses: 1,
          })
        }
      } else {
        landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: '/models/pose_landmarker_lite.task', delegate: 'CPU' },
          runningMode: 'VIDEO',
          numPoses: 1,
        })
      }
      if (generation !== cameraGeneration.current) {
        landmarker.close()
        return
      }
      landmarkerRef.current = landmarker
      setHandStatus('手部加载中')
      const loadHand = (delegate: 'CPU' | 'GPU') => {
        handInterval.current = delegate === 'GPU' ? 60 : 105
        return HandLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: '/models/hand_landmarker.task', delegate },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.36,
          minHandPresenceConfidence: 0.35,
          minTrackingConfidence: 0.4,
        })
      }
      void loadHand(selectedDelegate)
        .catch((error) => {
          if (selectedDelegate === 'CPU' || generation !== cameraGeneration.current) throw error
          return loadHand('CPU')
        })
        .then((detector) => {
          if (generation !== cameraGeneration.current) {
            detector.close()
            return
          }
          handRef.current = detector
          setHandStatus('手部待识别')
        })
        .catch(() => {
          if (generation === cameraGeneration.current) setHandStatus('仅姿态定位')
        })
      setDelegate(selectedDelegate)
      setStatus('running')
    } catch (error) {
      if (generation !== cameraGeneration.current) return
      stopCamera()
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        setStatus('denied')
        setMessage('相机权限未开启。你可以在浏览器设置中允许访问，再重新尝试。')
      } else if (error instanceof DOMException && error.name === 'NotFoundError') {
        setStatus('error')
        setMessage('未检测到相机设备，请连接相机后重试。')
      } else if (error instanceof DOMException && error.name === 'NotReadableError') {
        setStatus('error')
        setMessage('相机正被其他应用占用，请关闭占用后重试。')
      } else if (error instanceof DOMException && error.name === 'OverconstrainedError') {
        setStatus('error')
        setMessage('当前设备没有满足要求的摄像头。')
      } else {
        setStatus('error')
        setMessage('相机启动失败，请重试。')
      }
    }
  }

  useEffect(() => {
    window.addEventListener('pagehide', stopCamera)
    return () => {
      window.removeEventListener('pagehide', stopCamera)
      releaseCamera()
    }
  }, [releaseCamera, stopCamera])

  return (
    <section className="camera-panel" aria-label="本地实时试穿相机">
      <div className="camera-window">
        <video
          ref={videoRef}
          className={status === 'running' ? 'camera-video visible' : 'camera-video'}
          playsInline
          muted
        />
        <canvas ref={canvasRef} className="pose-canvas" aria-label="本地姿态关键点" />
        {overlay}
        {status !== 'running' && (
          <div className="camera-placeholder">
            <div className="camera-orbit">
              <Camera size={28} strokeWidth={1.4} />
            </div>
            <span>
              {status === 'starting' ? '正在准备本地试穿…' : '镜头只在你的设备上处理'}
            </span>
          </div>
        )}
        <div className="camera-topline">
          <span className="live-dot" /> 本地实时模式
        </div>
        {status === 'running' && (
          <div className="fps-pill">
            {delegate} · {fps} FPS · 中位 {medianMs} ms · {handStatus}
          </div>
        )}
        <div className="camera-guide">
          <span />
          坐姿也可以，请让双肩完整入镜
          <span />
        </div>
      </div>
      {message && (
        <p className="camera-message" role="status">
          {message}
        </p>
      )}
      <div className="camera-controls">
        <div className="privacy-note">
          <ShieldCheck size={16} /> 视频仅在本机处理，不会上传
        </div>
        {status === 'running' ? (
          <button
            className="button button-dark"
            onClick={() => {
              stopCamera()
              onFinish?.()
            }}
          >
            <CameraOff size={17} /> 结束体验
          </button>
        ) : (
          <button
            className="button button-dark"
            onClick={startCamera}
            disabled={status === 'starting'}
          >
            {status === 'starting' ? (
              <LoaderCircle className="spin" size={17} />
            ) : (
              <Camera size={17} />
            )}
            {status === 'starting'
              ? '正在启动'
              : status === 'denied'
                ? '重新开启相机'
                : '开启本地相机'}
          </button>
        )}
      </div>
      <div className="camera-options">
        <label>
          <input
            type="checkbox"
            checked={smoothPose}
            onChange={(event) => setSmoothPose(event.target.checked)}
          />
          关键点平滑
        </label>
        <label>
          <input
            type="checkbox"
            checked={showPosePoints}
            onChange={(event) => setShowPosePoints(event.target.checked)}
          />
          显示姿态点
        </label>
      </div>
    </section>
  )
}
