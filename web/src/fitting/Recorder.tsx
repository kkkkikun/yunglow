import { Circle, Download, Square, X } from 'lucide-react'
import { useEffect, useRef, useState, type RefObject } from 'react'

export default function Recorder({
  canvas,
  onError,
}: {
  canvas: RefObject<HTMLCanvasElement | null>
  onError: (text: string) => void
}) {
  const [recording, setRecording] = useState(false)
  const [url, setUrl] = useState('')
  const [extension, setExtension] = useState('')
  const [seconds, setSeconds] = useState(0)
  const recorder = useRef<MediaRecorder | null>(null)

  useEffect(() => {
    if (!recording) return
    const start = performance.now()
    const interval = window.setInterval(() => {
      const duration = Math.floor((performance.now() - start) / 1000)
      setSeconds(duration)
      if (duration >= 30 && recorder.current?.state === 'recording') recorder.current.stop()
    }, 250)
    return () => window.clearInterval(interval)
  }, [recording])
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url)
    },
    [url],
  )
  useEffect(
    () => () => {
      const current = recorder.current
      if (current) {
        current.onstop = null
        current.onerror = null
        current.ondataavailable = null
        if (current.state !== 'inactive') current.stop()
        current.stream.getTracks().forEach((t) => t.stop())
      }
    },
    [],
  )

  function start() {
    let stream: MediaStream | undefined
    try {
      const surface = canvas.current
      if (!surface?.captureStream || typeof MediaRecorder === 'undefined') throw new Error()
      stream = surface.captureStream(24)
      const clip = new MediaRecorder(stream)
      const chunks: Blob[] = []
      recorder.current = clip
      clip.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data)
      }
      clip.onstop = () => {
        clip.stream.getTracks().forEach((track) => track.stop())
        setRecording(false)
        recorder.current = null
        if (!chunks.length) {
          onError('未能录制视频，请换用系统浏览器')
          return
        }
        setExtension(clip.mimeType.includes('mp4') ? 'mp4' : 'webm')
        setUrl(URL.createObjectURL(new Blob(chunks, { type: clip.mimeType })))
      }
      clip.onerror = () => {
        onError('录像失败，请检查浏览器支持情况')
        setRecording(false)
      }
      clip.start()
      setSeconds(0)
      setRecording(true)
    } catch {
      stream?.getTracks().forEach((t) => t.stop())
      onError('此浏览器不支持录像，可继续实时试穿')
    }
  }
  if (url)
    return (
      <>
        <a className="media-action" href={url} download={'YUNGLOW.' + extension}>
          <Download />
          保存录像
        </a>
        <button className="tool" onClick={() => setUrl('')} aria-label="丢弃录像">
          <X />
        </button>
      </>
    )
  return recording ? (
    <button
      className="media-action"
      onClick={() => recorder.current?.state === 'recording' && recorder.current.stop()}
    >
      <Square size={15} fill="currentColor" />
      停止 {seconds}s
    </button>
  ) : (
    <button className="media-action" title="录制最多 30 秒，无声音" onClick={start}>
      <Circle size={15} color="#b34035" fill="#b34035" />
      开始录像
    </button>
  )
}
