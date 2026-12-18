import { Grid2X2, Heart, Plus, RectangleVertical, Search, Sparkles, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Sku } from '../types'
import { sceneHotspots, testScene } from './feed'
import type { useDiscovery } from './useDiscovery'
import './discover.css'

type Props = Omit<ReturnType<typeof useDiscovery>, 'resetFeed'> & {
  skus: Sku[]
  onDesign: (skuId?: string, sceneId?: string) => void
  loadFailed?: boolean
}

const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })

function Photo({ src, alt, children }: { src: string; alt: string; children: ReactNode }) {
  const [failed, setFailed] = useState(false)
  if (failed || !/^\/(?![/\\])[A-Za-z0-9_./%-]+$/.test(src)) return <>{children}</>
  return <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} />
}

function ProductDetail({
  sku,
  sample,
  sceneId,
  onClose,
  onDesign,
}: {
  sku: Sku & { stock?: number }
  sample: boolean
  sceneId: string
  onClose: () => void
  onDesign: Props['onDesign']
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  const soldOut = sku.stock === 0
  return (
    <dialog
      className="discovery-product"
      aria-label="商品实拍与选款"
      ref={dialog}
      onCancel={onClose}
    >
      <header>
        <h2>商品实拍</h2>
        <button aria-label="关闭商品详情" onClick={onClose}>
          <X size={20} />
        </button>
      </header>
      {sample && <p>隔离测试素材 · 非真实报价</p>}
      <Photo src={sku.photo_url} alt={sku.color_name + ' 商品实拍'}>
        <div className="discovery-placeholder">暂无商品实拍图</div>
      </Photo>
      <p>
        {sku.color_name} {sku.size} · {sample ? '演示基础价' : '商家基础价'}{' '}
        {currency.format(sku.base_fen / 100)}
      </p>
      <button
        className="button button-dark"
        disabled={soldOut}
        onClick={() => onDesign(sku.sku_id, sceneId)}
      >
        {soldOut ? '当前款式已售罄' : '定制这款'}
      </button>
    </dialog>
  )
}

export function Discover({
  scenes,
  nextCursor,
  skus,
  busy,
  error,
  retry,
  react,
  more,
  onDesign,
  loadFailed,
}: Props) {
  const [compact, setCompact] = useState(false)
  const [query, setQuery] = useState('')
  const [activeTag, setActiveTag] = useState('')
  const [detail, setDetail] = useState<{ sku: Sku; sample: boolean; sceneId: string } | null>(
    null,
  )
  const allTags = [...new Set(scenes.flatMap((scene) => scene.tags))]
  const needle = query.trim().toLowerCase()
  const cards = scenes
    .map((scene) => ({ scene, points: sceneHotspots(scene, skus) }))
    .filter((card) => card.points.length)
    .filter((card) => {
      if (activeTag && !card.scene.tags.includes(activeTag)) return false
      if (!needle) return true
      const haystack = [
        card.scene.tags.join(' '),
        card.scene.reason,
        ...card.points.map((point) => `${point.sku.color_name} ${point.sku.size ?? ''}`),
      ]
        .join(' ')
        .toLowerCase()
      return needle.split(/\s+/).every((word) => haystack.includes(word))
    })
  const disabled = busy || Boolean(error)
  return (
    <section className="discover-content" aria-label="搭配灵感">
      <div className="discover-toolbar">
        <div>
          <p className="eyebrow">从商品开始</p>
          <span>已经有喜欢的款式？直接选款并查看服务端报价。</span>
        </div>
        <button className="button button-dark" onClick={() => onDesign()}>
          直接选款
        </button>
      </div>
      <div className="discovery-switch" role="group" aria-label="灵感视图">
        <button aria-pressed={!compact} onClick={() => setCompact(false)}>
          <RectangleVertical size={16} />
          大图
        </button>
        <button aria-pressed={compact} onClick={() => setCompact(true)}>
          <Grid2X2 size={16} />
          双列
        </button>
      </div>
      <div className="discovery-search" role="search">
        <Search size={16} />
        <input
          aria-label="搜索灵感"
          placeholder="搜索颜色、风格或场景"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {(query || activeTag) && (
          <button
            onClick={() => {
              setQuery('')
              setActiveTag('')
            }}
          >
            清除
          </button>
        )}
      </div>
      {allTags.length > 1 && (
        <div className="discovery-tags" aria-label="按标签筛选">
          <button aria-pressed={!activeTag} onClick={() => setActiveTag('')}>
            全部
          </button>
          {allTags.map((tag) => (
            <button
              key={tag}
              aria-pressed={activeTag === tag}
              onClick={() => setActiveTag(activeTag === tag ? '' : tag)}
            >
              {tag}
            </button>
          ))}
        </div>
      )}
      {error && (
        <div className="discovery-error" role="alert">
          {error} <button onClick={retry}>重试</button>
        </div>
      )}
      {busy && <p role="status">正在更新灵感…</p>}
      {!cards.length && !query && !activeTag && (
        <div className="empty-state">
          <h2>{loadFailed ? '灵感暂时无法读取' : '今天的灵感看完啦'}</h2>
          <p>
            {loadFailed
              ? '请点上方重试，网络恢复后重新加载。'
              : '也可以直接选款，试试喜欢的颜色。'}
          </p>
        </div>
      )}
      {!cards.length && (query || activeTag) && (
        <div className="empty-state">
          <h2>没有符合的灵感</h2>
          <p>换个关键词，或清除筛选看看全部灵感。</p>
          <button
            className="button button-dark"
            onClick={() => {
              setQuery('')
              setActiveTag('')
            }}
          >
            清除搜索
          </button>
        </div>
      )}
      <div className="discover-grid" data-columns={compact ? 2 : 1} aria-busy={busy}>
        {cards.map(({ scene, points }, index) => {
          const sample = testScene(scene)
          const label = scene.tags.join(' · ')
          return (
            <article
              key={scene.scene_id}
              data-scene-id={scene.scene_id}
              className={'inspiration-card inspiration-' + (index % 3)}
            >
              <div className="scene-art">
                <Photo
                  key={scene.image_url}
                  src={scene.image_url}
                  alt={'AI 搭配灵感图：' + label}
                >
                  {sample ? (
                    <div className="discovery-fixture">
                      <span className="art-orb" />
                      <span className="art-sun" />
                      <div
                        className="art-knit"
                        style={{
                          backgroundColor: points[0].sku.swatch_hex,
                          backgroundImage: 'none',
                        }}
                      >
                        <span className="knit-neck" />
                        <span className="knit-sleeve left" />
                        <span className="knit-sleeve right" />
                      </div>
                      <span className="discovery-caption">款式示意</span>
                    </div>
                  ) : (
                    <div className="discovery-placeholder">暂无灵感图</div>
                  )}
                </Photo>
                {points.map(({ sku, x, y }) => (
                  <button
                    key={sku.sku_id}
                    className="discovery-point"
                    style={{ left: x * 100 + '%', top: y * 100 + '%' }}
                    aria-label={'查看商品实拍：' + sku.color_name + ' ' + (sku.size ?? '')}
                    onClick={() => setDetail({ sku, sample, sceneId: scene.scene_id })}
                  >
                    <Plus size={16} />
                  </button>
                ))}
              </div>
              <div className="scene-meta">
                <p className="discovery-label">
                  AI 搭配灵感图{sample && <span>隔离测试素材</span>}
                </p>
                <h2>{label}</h2>
                <p className="reason-line">
                  <Sparkles size={14} />
                  {scene.reason}
                </p>
                <div className="scene-actions">
                  <button disabled={disabled} onClick={() => react(scene, 'like')}>
                    <Heart size={15} />
                    喜欢这组
                  </button>
                  <button
                    disabled={disabled}
                    aria-label="跳过这组灵感"
                    onClick={() => react(scene, 'skip')}
                  >
                    跳过
                  </button>
                </div>
              </div>
            </article>
          )
        })}
      </div>
      {nextCursor && (
        <button className="button" disabled={disabled} onClick={more}>
          更多灵感
        </button>
      )}
      {detail && (
        <ProductDetail {...detail} onClose={() => setDetail(null)} onDesign={onDesign} />
      )}
    </section>
  )
}
