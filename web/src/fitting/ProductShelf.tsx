import { useEffect, useMemo, useRef } from 'react'
import { Sparkles } from 'lucide-react'
import type { Product } from '../design/design'

export default function ProductShelf({ products }: { products: Product[] }) {
  const rail = useRef<HTMLDivElement>(null)
  const featured = useMemo(
    () =>
      products.flatMap((product) =>
        product.skus
          .filter(
            (sku) =>
              sku.stock > 0 &&
              sku.photo_url &&
              !sku.sku_id.startsWith('test-') &&
              !sku.product_id.startsWith('test-'),
          )
          .map((sku) => ({ product, sku })),
      ),
    [products],
  )

  useEffect(() => {
    if (featured.length < 2) return
    const timer = window.setInterval(() => {
      const element = rail.current
      const card = element?.querySelector<HTMLElement>('.editorial-shelf-card')
      if (!element || !card) return
      if (element.scrollLeft + element.clientWidth >= element.scrollWidth - 8)
        element.scrollTo({ left: 0, behavior: 'smooth' })
      else element.scrollBy({ left: card.offsetWidth + 16, behavior: 'smooth' })
    }, 5000)
    return () => window.clearInterval(timer)
  }, [featured.length])

  return (
    <section className="wrap editorial-shelf" aria-label="品牌羊绒精选">
      <header className="editorial-shelf-head">
        <div>
          <p>ORDOS CASHMERE · EDITORIAL</p>
          <h2>品牌羊绒精选</h2>
        </div>
        <span>横向滑动浏览</span>
      </header>
      <div className="editorial-shelf-rail" ref={rail}>
        {featured.map(({ product, sku }) => (
          <article className="editorial-shelf-card" key={sku.sku_id}>
            <div className="editorial-shelf-image">
              <img
                src={sku.photo_url}
                alt={product.name + ' · ' + sku.color_name}
                loading="lazy"
              />
            </div>
            <div className="editorial-shelf-meta">
              <strong>{product.name}</strong>
              <span>
                {sku.color_name}
                {sku.size ? ' · ' + sku.size : ''}
              </span>
            </div>
          </article>
        ))}
        {!featured.length && (
          <div className="editorial-shelf-empty">
            <Sparkles />
            <span>品牌商品图片接入后，将在这里横向展示</span>
          </div>
        )}
      </div>
    </section>
  )
}
