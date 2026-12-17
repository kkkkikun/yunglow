import { useEffect, useRef } from 'react'
import { drawGarment, type GarmentAppearance, type PoseFrame } from './garment'
import './garment.css'

type Props = {
  frameRef: { current: PoseFrame | null }
  appearance: GarmentAppearance
}

export default function GarmentOverlay({ frameRef, appearance }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return

    let animationFrame = 0
    let lastTimestamp = -1
    let hadFrame = false
    const render = () => {
      const frame = frameRef.current
      if (frame && frame.timestamp !== lastTimestamp) {
        lastTimestamp = frame.timestamp
        if (canvas.width !== frame.width) canvas.width = frame.width
        if (canvas.height !== frame.height) canvas.height = frame.height
        hadFrame = drawGarment(context, frame, appearance)
      } else if (!frame && hadFrame) {
        context.clearRect(0, 0, canvas.width, canvas.height)
        hadFrame = false
        lastTimestamp = -1
      }
      animationFrame = window.requestAnimationFrame(render)
    }

    animationFrame = window.requestAnimationFrame(render)
    return () => {
      window.cancelAnimationFrame(animationFrame)
      context.clearRect(0, 0, canvas.width, canvas.height)
    }
  }, [appearance, frameRef])

  return <canvas ref={canvasRef} className="garment-overlay" aria-label="隔离测试衣片示意" />
}
