import { useState } from 'react'
import type { EmbroideryColor, EmbroideryPosition, Preview } from './design'

const threadColors: Record<EmbroideryColor, string> = {
  warm_gold: '#b18443',
  ivory: '#fff3d8',
  dark_brown: '#594133',
}

function GarmentFallback({ color }: { color: string }) {
  return (
    <svg
      className="yd-artwork-fallback"
      viewBox="0 0 400 460"
      role="img"
      aria-label="羊绒针织衣片示意图"
    >
      <defs>
        <linearGradient id="cashmere-shade" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.18" />
          <stop offset="0.48" stopColor={color} />
          <stop offset="1" stopColor="#17232d" stopOpacity="0.3" />
        </linearGradient>
        <pattern id="cashmere-knit" width="12" height="12" patternUnits="userSpaceOnUse">
          <path
            d="M1 2c3 0 3 7 6 7s3-7 6-7M-5 8c3 0 3 7 6 7s3-7 6-7"
            fill="none"
            stroke="#fff"
            strokeOpacity=".16"
            strokeWidth="1.2"
          />
        </pattern>
      </defs>
      <path
        d="M133 68 163 48q37-23 74 0l30 20 63 49-28 47-35-24v239H133V140l-35 24-28-47z"
        fill="url(#cashmere-shade)"
        stroke="#26323a"
        strokeOpacity=".22"
        strokeWidth="3"
      />
      <path
        d="M133 68 163 48q37-23 74 0l30 20 63 49-28 47-35-24v239H133V140l-35 24-28-47z"
        fill="url(#cashmere-knit)"
      />
      <path
        d="M163 57q37 47 74 0"
        fill="none"
        stroke="#f7eee1"
        strokeOpacity=".72"
        strokeWidth="10"
      />
      <path
        d="M139 367h122M82 150l28 19m208-19-28 19"
        stroke="#fff"
        strokeOpacity=".23"
        strokeWidth="4"
      />
      <path d="M151 151v205m98-205v205" stroke="#182631" strokeOpacity=".11" strokeWidth="8" />
    </svg>
  )
}

function Embroidery({
  text,
  position,
  color,
}: {
  text?: string | null
  position: EmbroideryPosition
  color: EmbroideryColor
}) {
  if (!text) return null
  return (
    <span
      className={`yd-artwork-text yd-artwork-text-${position}`}
      style={{ color: threadColors[color] }}
      aria-label={`刺绣文字：${text}`}
    >
      {text}
    </span>
  )
}

export function DesignArtwork({
  preview,
  embroideryText,
  embroideryPosition,
  embroideryColor,
}: {
  preview: Preview
  embroideryText: string
  embroideryPosition: EmbroideryPosition
  embroideryColor: EmbroideryColor
}) {
  const [failedUrl, setFailedUrl] = useState('')
  const color = /^#[0-9a-fA-F]{6}$/.test(preview.sku.swatch_hex ?? '')
    ? preview.sku.swatch_hex!
    : '#8d8274'
  const photoUrl = preview.sku.photo_url
  const overlayUrl = preview.craft?.overlay_url
  return (
    <div className="yd-artwork" aria-label={`${preview.product.name} 定制效果预览`}>
      {photoUrl && failedUrl !== photoUrl ? (
        <img
          className="yd-artwork-photo"
          src={photoUrl}
          alt={`${preview.product.name} · ${preview.sku.color_name}`}
          onError={() => setFailedUrl(photoUrl)}
        />
      ) : (
        <GarmentFallback color={color} />
      )}
      {overlayUrl && (
        <img
          className={`yd-artwork-overlay yd-artwork-overlay-${embroideryPosition}`}
          src={overlayUrl}
          alt=""
          aria-hidden="true"
        />
      )}
      <Embroidery text={embroideryText} position={embroideryPosition} color={embroideryColor} />
      <span className="yd-artwork-label">定制效果示意 · 测试素材</span>
    </div>
  )
}
