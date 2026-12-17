import { ImagePlus } from 'lucide-react'
import { colorName, styles, type Shape } from './looks'
import { catalogItem } from './catalog'

export default function GarmentPhoto({
  shape,
  color,
  src,
  className = '',
}: {
  shape: Shape
  color?: string
  src?: string | null
  className?: string
}) {
  const item = catalogItem(shape)
  return (
    <div
      className={'garment-photo ' + className}
      role="img"
      aria-label={styles[shape].name + '商品实拍待补充'}
    >
      {src ? (
        <img src={src} alt={styles[shape].name + '羊绒商品实拍'} />
      ) : (
        <>
          <div className="garment-photo-meta">
            <span>ORDOS CASHMERE</span>
            <span>{item.code} / 05</span>
          </div>
          <div className="garment-photo-empty">
            <ImagePlus aria-hidden="true" />
            <strong>等待商品实拍</strong>
            <span>
              {item.silhouette} · {colorName(color ?? '#a87952')}
            </span>
          </div>
          <span
            className="garment-photo-tone"
            style={{ backgroundColor: color ?? '#a87952' }}
          />
          <span className="garment-photo-caption">{item.detail}</span>
        </>
      )}
    </div>
  )
}
