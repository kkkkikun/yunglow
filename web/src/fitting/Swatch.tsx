import { useEffect, useRef, useState } from 'react'
import { makeLayers } from './knit'
import { colorName, styleName, type Look } from './looks'

export default function Swatch({ look, size = 208 }: { look: Look; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    void makeLayers(look, size)
      .then(({ flat }) => {
        const ctx = ref.current?.getContext('2d')
        if (!ctx || !active) return
        ctx.clearRect(0, 0, size, size)
        ctx.drawImage(flat, 0, 0)
        setError(false)
      })
      .catch(() => {
        if (active) setError(true)
      })
    return () => {
      active = false
    }
  }, [look, size])
  return error ? (
    <span>图片加载失败</span>
  ) : (
    <canvas
      ref={ref}
      width={size}
      height={size}
      role="img"
      aria-label={colorName(look.color) + styleName(look)}
    />
  )
}
