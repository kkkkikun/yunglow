import './storefront.css'
import './edition.css'
import './motion.css'
import './room.css'
import { studioUrl } from './studio'
import { listFavorites, putFavorite, deleteFavorite } from './profile/api'
import { shot, shoots } from './shoots'
import { useEffect, useState, useMemo, useRef } from 'react'
import {
  Search,
  Heart,
  House,
  LayoutGrid,
  Camera,
  Shirt,
  UserRound,
  ChevronLeft,
  ChevronRight,
  Maximize,
  ArrowUpRight,
  ShieldCheck,
  Pencil,
  SlidersHorizontal,
  Image as PhotoIcon,
  Share,
  Plus,
  X,
} from 'lucide-react'
import { loadExperience, revokeExperience } from './api'
import { newReaction, sendReaction } from './discover/feed'
import {
  signature,
  loadWardrobe,
  storeWardrobe,
  colorName,
  styleName,
  styles,
  shapes,
  type Look,
} from './fitting/looks'
import { catalog, groups, modes, photos, mock, types, supports, type Item } from './collection'
import { Intro, Hero, ProductImage, Brand, Knit } from './Pieces'
import Editor, { type DesignInput } from './fitting/Editor'

import Dialog from './fitting/Dialog'
import Display from './Display'
import Mirror from './Mirror'

const nav = ['首页', '分类', '实时试穿', '衣橱', '我的']
const icons = [House, LayoutGrid, Camera, Shirt, UserRound]
const paths = [
  '',
  'category',
  'try-on',
  'wardrobe',
  'profile',
  'discover',
  'shop',
  'detail',
  'design',
  'display',
]
const tabs = ['首页', '虚拟试穿', '穿搭灵感', '我的衣橱']
const stageKey = 'yunglow:stage-session'
function page() {
  return Math.max(0, paths.indexOf(location.hash.slice(1) || location.pathname.slice(1)))
}
function go(i: number) {
  if (page() === i) {
    window.scrollTo(0, 0)
    return
  }
  location.hash = paths[i] || 'home'
}
function back(to = 0) {
  if (history.state?.inside) history.back()
  else go(to)
}
export default function App() {
  const [p, jump] = useState(page),
    [desktop, wide] = useState(innerWidth > 760)
  const requestedStage = p === 9
  const [data, load] = useState<Awaited<ReturnType<typeof loadExperience>>>({
    products: [],
    scenes: [],
    nextCursor: null,
  })
  const [notice, notify] = useState(''),
    [error, fail] = useState(''),
    [attempt, reload] = useState(0)
  const [locked, lock] = useState(() => {
    try {
      return Boolean(localStorage.getItem(stageKey))
    } catch {
      return false
    }
  })
  const [stage, show] = useState(false)
  const all = useMemo(() => catalog(data.products), [data])
  const deep = useRef(new URLSearchParams(location.search).get('product'))
  useEffect(() => {
    if (!deep.current || !all.length || p === 9) return
    const a = all.find((i) => i.id === deep.current)
    deep.current = null
    if (!a) {
      notify('商品暂不可用，请重新选款')
      list()
      return
    }
    chooseSize(a.sizes[0] ?? '')
    pick(a.id)
    wear(a.look)
    go(7)
  }, [all, p])
  const [look, wear] = useState<Look>(shoots[0].look),
    [selected, pick] = useState(''),
    [size, chooseSize] = useState('M')
  const item = all.find((i) => i.id === selected)
  const variants = item?.productId ? all.filter((i) => i.productId === item.productId) : []
  const [saved, save] = useState(loadWardrobe),
    [ids, mark] = useState<string[]>([])
  const [ward, custom] = useState(false),
    [manage, organize] = useState(false),
    [checked, check] = useState<string[]>([])
  const [edit, design] = useState(false),
    [checkout, buy] = useState(false),
    [query, q] = useState(''),
    [search, find] = useState(false)
  const [designInput, setDesignInput] = useState<DesignInput | null>(null)
  const [group, category] = useState('新品'),
    [filter, filterBy] = useState(''),
    [type, kind] = useState(-1),
    [tone, paint] = useState(''),
    [shape, cut] = useState(''),
    [order, sort] = useState(''),
    [limit, more] = useState(12)
  const [image, slide] = useState(0),
    [zoom, enlarge] = useState(false),
    [guide, help] = useState(false)
  const [grid, view] = useState(false),
    [hidden, hide] = useState<string[]>([])
  const touch = useRef(0)
  const kept = saved.some((l) => signature(l) === signature(look))
  function keep(l: Look, remove = false) {
    const rest = saved.filter((k) => signature(k) !== signature(l))
    const next = remove ? rest : [l, ...rest]
    save(next)
    custom(true)
    notify(storeWardrobe(next) ? (remove ? '已移除' : '已收藏到定制方案') : '仅本次有效')
  }
  const pendingLikes = useRef(new Set<string>())
  async function toggle(i: Item) {
    const id = i.productId ?? i.id
    if (pendingLikes.current.has(id)) return
    pendingLikes.current.add(id)
    const has = ids.includes(id)
    try {
      if (has) await deleteFavorite('product', id)
      else await putFavorite('product', id)
      mark((current) => (has ? current.filter((v) => v !== id) : [...current, id]))
      custom(false)
      notify(has ? '已取消收藏' : '已收藏单品')
    } catch {
      notify('收藏未同步，请重试')
    } finally {
      pendingLikes.current.delete(id)
    }
  }
  const [scene, setScene] = useState<string>()
  function studio(view: 'design' | 'tryon' | 'stylist', i: Item, source?: string) {
    if (!i.sku) {
      buy(true)
      return
    }
    location.assign(studioUrl(view, i.sku, source))
  }
  useEffect(() => {
    function restore(event: PageTransitionEvent) {
      if (event.persisted) location.reload()
    }
    window.addEventListener('pageshow', restore)
    const resize = () => wide(innerWidth > 760)
    function sync() {
      const index = page()
      if (index !== 7 && location.search)
        history.replaceState(history.state, '', location.pathname + location.hash)
      jump(index)
      history.replaceState({ inside: true }, '')
      window.scrollTo(0, 0)
      design(false)
      buy(false)
      find(false)
      organize(false)
      check([])
      enlarge(false)
      help(false)
    }
    window.addEventListener('resize', resize)
    window.addEventListener('hashchange', sync)
    return () => {
      window.removeEventListener('pageshow', restore)
      window.removeEventListener('resize', resize)
      window.removeEventListener('hashchange', sync)
    }
  }, [])
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => notify(''), 2400)
    return () => clearTimeout(t)
  }, [notice])
  useEffect(() => {
    if (locked || stage !== requestedStage) return
    const abort = new AbortController()
    fail('')
    loadExperience(abort.signal)
      .then((v) => {
        if (abort.signal.aborted) return
        load(v)
        if (!stage)
          void listFavorites('product')
            .then((items) => {
              if (!abort.signal.aborted) mark(items.map((f) => f.target_id))
            })
            .catch(() => {
              if (!abort.signal.aborted) notify('暂时无法读取收藏')
            })
      })
      .catch(() => {
        if (!abort.signal.aborted) fail('未连接商品服务')
      })
    return () => abort.abort()
  }, [attempt, stage, locked, requestedStage])
  useEffect(() => {
    if (!locked && stage === (p === 9)) return
    let alive = true
    async function switchSession() {
      try {
        localStorage.setItem(stageKey, 'pending')
        await revokeExperience()
        if (!alive) return
        if (p !== 9) localStorage.removeItem(stageKey)
        show(p === 9)
        lock(false)
        wear(shoots[0].look)
        pick('')
        mark([])
        setScene(undefined)
        setDesignInput(null)
        load({ products: [], scenes: [], nextCursor: null })
        hide([])
        fail('')
      } catch {
        if (alive) {
          lock(true)
          fail('会话清理失败，请检查连接')
        }
      }
    }
    // StrictMode 试挂载会立即清理，避免同时发起两次会话切换。
    void Promise.resolve().then(() => {
      if (alive) return switchSession()
    })
    return () => {
      alive = false
    }
  }, [p, stage, locked, attempt])
  function startStage() {
    void document.documentElement.requestFullscreen?.().catch(() => {})
    go(9)
  }
  function select(i: Item, live = false, source?: string) {
    if (live && i.sku) return studio('tryon', i, source)
    if (!live && i.sku)
      history.replaceState(
        history.state,
        '',
        '/?product=' + encodeURIComponent(i.sku) + location.hash,
      )
    setScene(source)
    pick(i.id)
    wear(i.look)
    chooseSize(i.sizes.includes('M') ? 'M' : i.sizes[0] || '')
    slide(0)
    go(live && supports(i) ? 2 : 7)
  }
  function list(g = '', n = -1, text = '') {
    filterBy(g)
    kind(n)
    q(text)
    find(false)
    paint('')
    cut('')
    sort('')
    more(12)
    go(6)
  }
  function openWard(tab = false) {
    custom(tab)
    organize(false)
    check([])
    go(3)
  }
  function likeButton(i: Item) {
    return (
      <button className="likeIt" aria-label="收藏单品" onClick={() => toggle(i)}>
        <Heart fill={ids.includes(i.productId ?? i.id) ? '#06472c' : 'none'} />
      </button>
    )
  }
  function selectMany(id: string) {
    check(checked.includes(id) ? checked.filter((v) => v !== id) : [...checked, id])
  }
  function card(i: Item, batch = false) {
    return (
      <article key={i.id}>
        <div className="tile">
          <button
            className="whole"
            onClick={() => (batch ? selectMany(i.id) : select(i))}
            aria-label={i.title}
          >
            <ProductImage item={i} />
          </button>
          {batch ? (
            <input
              type="checkbox"
              checked={checked.includes(i.id)}
              onChange={() => selectMany(i.id)}
            />
          ) : (
            likeButton(i)
          )}
          {!batch && supports(i) && (
            <button className="tiny" onClick={() => select(i, true)}>
              <Camera />
              试穿
            </button>
          )}
        </div>
        <p>{i.title}</p>
        <div className="specks">
          {i.colors.map((c) => (
            <i key={c} style={{ background: c }} />
          ))}
        </div>
      </article>
    )
  }
  const wall = (items: Item[], batch = false) =>
    items.length ? (
      <div className="wall">{items.map((i) => card(i, batch))}</div>
    ) : (
      <div className="blank">
        暂无匹配的商品
        <button onClick={() => list()}>
          查看全部 <ChevronRight />
        </button>
      </div>
    )
  const match = all.filter(
    (i) =>
      (!filter || filter === groups[0] || i.group === filter) &&
      (type < 0 || i.type === type) &&
      (!tone || i.colors.includes(tone)) &&
      (!shape ||
        (supports(i) &&
          ([2781, 2769, 2796].includes(i.look.photoId ?? 0) ? 'polo' : i.look.shape) ===
            shape)) &&
      [i.title, i.group, types[i.type], ...i.colors.map(colorName)]
        .join('')
        .includes(query.trim()),
  )
  if (order === 'name') match.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'))
  if (order === 'reverse') match.reverse()
  const header = (
    <header className="storeHead">
      <button onClick={() => go(0)}>
        <Brand />
      </button>
      <nav>
        {tabs.map((s, i) => (
          <button
            key={s}
            aria-current={p === [0, 2, 5, 3][i] ? 'page' : undefined}
            onClick={() => go([0, 2, 5, 3][i])}
          >
            {s}
          </button>
        ))}
      </nav>
      <div>
        <button
          aria-label="搜索"
          onClick={() => {
            q('')
            find(true)
          }}
        >
          <Search />
        </button>
        <button aria-label="收藏" onClick={() => openWard()}>
          <Heart />
        </button>
        <button className="desktop" onClick={() => go(4)}>
          我的
        </button>
        <button onClick={startStage} className="desktop">
          <Maximize />
          大屏模式
        </button>
      </div>
    </header>
  )
  const menu = (
    <div className="menu">
      {modes.map((s, i) => (
        <button
          key={s}
          aria-current={(p === 5 ? i === 5 : i === 0) ? 'page' : undefined}
          onClick={() => (i === 5 ? go(5) : i ? list(s) : go(0))}
        >
          {s}
        </button>
      ))}
    </div>
  )
  const bar = (
    <footer className="bar">
      {nav.map((n, i) => {
        const Icon = icons[i]
        return (
          <button
            key={n}
            aria-current={
              i === ([1, 6, 7].includes(p) ? 1 : p === 5 ? 0 : p) ? 'page' : undefined
            }
            onClick={() => go(i)}
          >
            <Icon />
            {n}
          </button>
        )
      })}
    </footer>
  )
  const shortcuts = ['当季新品', '经典系列', '人气单品', '穿搭灵感']
  const featured = [1, 2, 0, 3]
    .map((n) => all.find((i) => i.id === ['ivory', 'camel', 'blue', 'style8'][n]))
    .filter((i): i is Item => !!i)
  function hero(n: number, live = false) {
    const a = featured[n] ?? all[n]
    if (!mock) {
      list()
      return
    }
    if (a) select(a, live)
    else list()
  }
  const stories = mock
    ? [
        { id: 'camel', title: '驼色通勤穿搭', sku: 'camel', url: shot(2757) },
        { id: 'blue', title: '雾蓝周末', sku: 'blue', url: photos[4] },
        { id: 'ivory', title: '日光与奶白', sku: 'ivory', url: photos[0] },
      ]
    : data.scenes
        .filter((s) => all.some((i) => i.id === s.hotspots[0]?.sku_id))
        .map((s) => ({
          id: s.scene_id,
          title: s.tags.join(' · '),
          sku: s.hotspots[0].sku_id,
          url: s.image_url,
        }))
  async function react(id: string, like: boolean, i: Item) {
    const s = data.scenes.find((s) => s.scene_id === id)
    if (!mock && s)
      try {
        await sendReaction(newReaction(s, like ? 'like' : 'skip'), new AbortController().signal)
        if (like) await putFavorite('scene', s.scene_id)
      } catch {
        notify('未能保存偏好，请重试')
        return
      }
    if (like) {
      if (!ids.includes(i.productId ?? i.id)) await toggle(i)
      else notify('已收藏单品')
    } else hide((a) => [...a, id])
  }
  const favorites = ids
    .map((id) => all.find((i) => (i.productId ?? i.id) === id))
    .filter((i): i is Item => !!i)
  const designModal = (
    <Editor
      close={() => (p === 8 ? back() : design(false))}
      initialValue={designInput}
      submit={(request) => {
        setDesignInput(request)
        notify(
          request.mode === 'image'
            ? `参考图片「${request.fileName}」已保存在当前页面内存中`
            : '文字描述已保存在当前页面内存中',
        )
        design(false)
        if (p === 8) go(2)
      }}
    />
  )
  const visible = stories.filter((s) => !hidden.includes(s.id))
  const home = p === 0 || p === 8
  if (locked || stage !== (p === 9))
    return (
      <div className="blank">
        {error || '切换展示模式…'}
        {error && <button onClick={() => reload(attempt + 1)}>重试清理</button>}
      </div>
    )
  return (
    <div className="edition">
      {stage ? (
        <Display
          items={all}
          finish={() => lock(true)}
          notify={notify}
          exit={() => {
            if (document.fullscreenElement) void document.exitFullscreen()
            go(0)
          }}
        />
      ) : (
        <>
          {(p !== 2 || desktop) && p !== 7 && header}
          {error && (
            <button className="errorLine" onClick={() => reload(attempt + 1)}>
              {error} · 重试
            </button>
          )}
          {home && desktop ? (
            <Intro start={() => go(2)} />
          ) : home ? (
            <>
              {menu}
              <Hero demo={mock} open={hero} tryIt={(n) => hero(n, true)} />
              <div className="lineTitle">
                <h2>人气单品</h2>
                <button onClick={() => list()}>
                  查看全部 <ChevronRight />
                </button>
              </div>
              {wall(all.slice(0, 8))}
              <button className="openRow" onClick={() => location.assign(studioUrl('design'))}>
                选款定制与报价
                <ChevronRight />
              </button>
            </>
          ) : null}
          {p === 1 && (
            <>
              <button className="openRow" onClick={() => list()}>
                全部可报价商品
                <ChevronRight />
              </button>
              <div className="shortcuts">
                {shortcuts.map((s, i) => (
                  <button key={s} onClick={() => (i === 3 ? go(5) : list(i ? '' : '新品'))}>
                    <img src={photos[[0, 1, 4, 3][i]]} />
                    {s}
                  </button>
                ))}
              </div>
              <h2 className="pageTitle">商品分类</h2>
              <section className="sorts">
                <aside>
                  {groups.map((g, i) => (
                    <button key={g} aria-pressed={group === g} onClick={() => category(g)}>
                      <img src={photos[[2, 0, 1, 4, 3][i]]} />
                      {g}
                    </button>
                  ))}
                </aside>
                <div>
                  <div className="lineTitle">
                    <h2>{group}</h2>
                    <button onClick={() => list(group)}>
                      查看全部 <ChevronRight />
                    </button>
                  </div>
                  {types.map((n, i) =>
                    group === '配饰'
                      ? i === 8 && (
                          <button key={n} onClick={() => list(group, i)}>
                            <img src={photos[2]} />
                            {n}
                            <ChevronRight />
                          </button>
                        )
                      : i < 8 && (
                          <button key={n} onClick={() => list(group, i)}>
                            <img
                              src={shot([2757, 2801, 2839, 2826, 2761, 2774, 2786, 2854][i])}
                              alt=""
                            />
                            {n}
                            <ChevronRight />
                          </button>
                        ),
                  )}
                </div>
              </section>
            </>
          )}
          {p === 6 && (
            <>
              <div className="listTitle">
                <button onClick={() => back(1)}>
                  <ChevronLeft />
                </button>
                <div>
                  <small>{filter || '精选'} /</small>
                  <h2>{query || types[type] || '全部商品'}</h2>
                </div>
              </div>
              <div className="filters">
                <select aria-label="排序" value={order} onChange={(e) => sort(e.target.value)}>
                  <option value="">综合排序</option>
                  <option value="name">名称排序</option>
                  <option value="reverse">倒序</option>
                </select>
                <select aria-label="版型" value={shape} onChange={(e) => cut(e.target.value)}>
                  <option value="">版型</option>
                  {mock && <option value="polo">翻领</option>}
                  {shapes.map((s) => (
                    <option key={s} value={s}>
                      {styles[s].short}
                    </option>
                  ))}
                </select>
                <select aria-label="颜色" value={tone} onChange={(e) => paint(e.target.value)}>
                  <option value="">颜色</option>
                  {Array.from(new Set(all.flatMap((i) => i.colors))).map((c) => (
                    <option key={c} value={c}>
                      {colorName(c)}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => {
                    paint('')
                    cut('')
                    sort('')
                  }}
                >
                  重置
                  <SlidersHorizontal />
                </button>
              </div>
              {wall(match.slice(0, limit))}
              {match.length > limit && (
                <button className="more" onClick={() => more(limit + 12)}>
                  加载更多
                </button>
              )}
            </>
          )}
          {p === 7 && !item && (
            <div className="blank">
              商品暂不可用<button onClick={() => list()}>浏览商品</button>
            </div>
          )}
          {p === 7 && item && (
            <>
              <div className="lineTitle">
                <button onClick={() => back(6)}>
                  <ChevronLeft />
                  <Brand />
                </button>
                <button
                  aria-label="分享"
                  onClick={async () => {
                    try {
                      const url = location.origin + '/?product=' + encodeURIComponent(item.id)
                      if (navigator.share) await navigator.share({ title: item.title, url })
                      else {
                        await navigator.clipboard.writeText(url)
                        notify('已复制商品链接')
                      }
                    } catch {
                      notify('未完成分享')
                    }
                  }}
                >
                  <Share />
                </button>
              </div>
              <section className="details">
                <div
                  className="gallery"
                  onTouchStart={(e) => (touch.current = e.touches[0].clientX)}
                  onTouchEnd={(e) => {
                    if (
                      item.photo !== item.detail &&
                      Math.abs(touch.current - e.changedTouches[0].clientX) > 40
                    )
                      slide(1 - image)
                  }}
                >
                  <button className="whole" onClick={() => enlarge(true)}>
                    {image ? (
                      <img className="fillArt" src={item.detail} />
                    ) : (
                      <ProductImage item={item} look={look} />
                    )}
                  </button>
                  {item.photo !== item.detail && (
                    <button className="count" onClick={() => slide(1 - image)}>
                      0{image + 1} / 02 <ChevronRight />
                    </button>
                  )}
                </div>
                <div className="info">
                  <small>CASHMERE COLLECTION</small>
                  <h2>{item.title}</h2>
                  <p>
                    颜色{' '}
                    {item.colorName ??
                      (item.colors.length ? colorName(look.color) : '以实拍为准')}
                  </p>
                  <div className="dots">
                    {variants.length > 1
                      ? variants.map((v) => (
                          <button
                            key={v.id}
                            aria-label={v.colorName}
                            aria-pressed={v.id === item.id}
                            style={{ background: v.look.color }}
                            onClick={() => select(v)}
                          />
                        ))
                      : item.colors.map((c) => (
                          <button
                            key={c}
                            aria-label={colorName(c)}
                            aria-pressed={look.color === c}
                            onClick={() => {
                              wear({ ...look, color: c })
                              slide(0)
                            }}
                            style={{ background: c }}
                          />
                        ))}
                  </div>
                  {item.sizes.length > 0 && (
                    <>
                      <div className="lineTitle">
                        尺码
                        <button onClick={() => help(true)}>
                          尺码指南 <ChevronRight />
                        </button>
                      </div>
                      <div className="sizes">
                        {item.sizes.map((s) => (
                          <button
                            key={s}
                            onClick={() => chooseSize(s)}
                            aria-pressed={size === s}
                          >
                            {s}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                  {supports(item) && (
                    <button
                      className="openRow"
                      onClick={() => (item.sku ? studio('design', item, scene) : design(true))}
                    >
                      <SlidersHorizontal />
                      自定义款式
                      <ChevronRight />
                    </button>
                  )}
                  <button className="openRow" onClick={() => studio('stylist', item, scene)}>
                    智能搭配
                    <ChevronRight />
                  </button>
                  <details>
                    <summary>商品详情 ＋</summary>
                    <p>
                      {item.title} · {item.group}{' '}
                      {mock ? ' · 样衣示意，颜色与尺码以实物为准' : ''}
                    </p>
                    <img src={item.detail} />
                  </details>
                </div>
              </section>
              <div className="purchase">
                {likeButton(item)}
                {supports(item) && (
                  <button
                    className="outline"
                    onClick={() => (item.sku ? studio('tryon', item, scene) : go(2))}
                  >
                    <Camera />
                    实时试穿
                  </button>
                )}
                <button className="forest" onClick={() => studio('design', item, scene)}>
                  定制与报价
                </button>
              </div>
              {zoom && (
                <button className="zoomArt" onClick={() => enlarge(false)}>
                  <X />
                  {image ? <img src={item.detail} /> : <ProductImage item={item} look={look} />}
                </button>
              )}
            </>
          )}
          {p === 2 && (
            <Mirror
              look={look}
              wear={(v) => {
                wear(v)
                pick(shoots.find((s) => s.main === v.photoId)?.id ?? '')
                chooseSize('M')
              }}
              notify={notify}
              leave={() => back()}
              edit={() => design(true)}
              save={() => keep(look, kept)}
              kept={kept}
              buy={() => buy(true)}
            />
          )}
          {p === 3 && (
            <>
              <div className="lineTitle">
                <h2>我的衣橱</h2>
                <button onClick={() => location.assign(studioUrl('saved'))}>全部收藏</button>
                <button
                  onClick={() => {
                    organize(!manage)
                    check([])
                  }}
                >
                  {manage ? '完成' : '管理'}
                </button>
              </div>
              <div className="menu">
                {['收藏单品', '定制方案'].map((n, i) => (
                  <button key={n} aria-current={customState(i)} onClick={() => openWard(!!i)}>
                    {n}
                  </button>
                ))}
              </div>
              {manage && (
                <button
                  className="more"
                  disabled={!checked.length}
                  onClick={() => {
                    if (!confirm('移除选中的 ' + checked.length + ' 项？')) return
                    if (ward) {
                      const a = saved.filter((l) => !checked.includes(signature(l)))
                      save(a)
                      storeWardrobe(a)
                    } else
                      favorites
                        .filter((i) => checked.includes(i.id))
                        .forEach((i) => void toggle(i))
                    check([])
                  }}
                >
                  移除所选（{checked.length}）
                </button>
              )}
              {!ward ? (
                wall(favorites, manage)
              ) : !saved.length ? (
                <div className="blank">
                  还没有定制方案<button onClick={() => design(true)}>去定制</button>
                </div>
              ) : (
                <div className="wall">
                  {saved.map((l) => (
                    <article key={signature(l)}>
                      <div className="tile">
                        <Knit look={l} />
                        {manage ? (
                          <input
                            type="checkbox"
                            checked={checked.includes(signature(l))}
                            onChange={() => selectMany(signature(l))}
                          />
                        ) : (
                          <button
                            className="tiny"
                            onClick={() => {
                              wear(l)
                              go(2)
                            }}
                          >
                            <Camera />
                            再次试穿
                          </button>
                        )}
                      </div>
                      <button
                        className="openRow"
                        onClick={() => {
                          wear(l)
                          design(true)
                        }}
                      >
                        {styleName(l)}
                        <Pencil />
                      </button>
                      <small>
                        {colorName(l.color)} · {l.knit}
                      </small>
                    </article>
                  ))}
                </div>
              )}
              <p className="privacy">方案保存在本机，不含照片和视频</p>
            </>
          )}
          {p === 4 && (
            <>
              <div className="profilePhoto">
                <h2>我的</h2>匿名体验
              </div>
              <button className="openRow" onClick={() => location.assign(studioUrl('profile'))}>
                订单与偏好
                <ChevronRight />
              </button>
              <button className="openRow" onClick={() => location.assign(studioUrl('design'))}>
                选款定制与报价
                <ChevronRight />
              </button>
              <button className="openRow" onClick={() => location.assign(studioUrl('saved'))}>
                全部收藏与已存方案
                <ChevronRight />
              </button>
              <div className="lineTitle">
                <h2>我的衣橱</h2>
                <button onClick={() => openWard(true)}>
                  {saved.length} 个方案 <ChevronRight />
                </button>
              </div>
              <div className="recent">
                {saved.slice(0, 4).map((l) => (
                  <button
                    key={signature(l)}
                    onClick={() => {
                      wear(l)
                      go(2)
                    }}
                  >
                    <Knit look={l} />
                  </button>
                ))}
                {!saved.length && (
                  <button onClick={() => openWard()}>
                    收藏单品 · {favorites.length} 件 <ChevronRight />
                  </button>
                )}
              </div>
              <button className="openRow inspireLink" onClick={() => go(5)}>
                <span className="editorialPic" />
                <h2>穿搭灵感</h2>
                <ChevronRight />
              </button>
              <div className="privacy">
                <ShieldCheck />
                隐私说明<p>试穿照片和视频仅在本机处理。关闭相机或离开试穿页面后停止采集。</p>
              </div>
            </>
          )}
          {p === 5 && (
            <>
              {menu}
              <div className="lineTitle">
                <button onClick={() => location.assign(studioUrl('discover'))}>
                  个性推荐 <ChevronRight />
                </button>
                <div>
                  <button onClick={() => view(false)} aria-label="大图">
                    <PhotoIcon />
                  </button>
                  <button onClick={() => view(true)} aria-label="双列">
                    <LayoutGrid />
                  </button>
                </div>
              </div>
              <section className={grid ? 'stories duo' : 'stories'}>
                {visible.map((s) => {
                  const i = all.find((v) => v.id === s.sku)
                  if (!i) return null
                  return (
                    <article key={s.id}>
                      <button
                        className={'editorialPic ' + (s.url ? 'customPic' : '')}
                        onClick={() => select(i, false, s.id)}
                        style={s.url ? { backgroundImage: 'url(' + s.url + ')' } : {}}
                      >
                        <Plus />
                        <small>{s.url && mock ? '搭配参考' : 'AI 搭配灵感图'}</small>
                      </button>
                      <div className="lineTitle">
                        <h2>{s.title}</h2>
                        <button aria-label="喜欢" onClick={() => react(s.id, true, i)}>
                          <Heart
                            fill={ids.includes(i.productId ?? i.id) ? '#06472c' : 'none'}
                          />
                        </button>
                        <button onClick={() => react(s.id, false, i)}>跳过</button>
                      </div>
                      <p>{s.sku === 'camel' ? '搭配米白阔腿裤和棕色手袋。' : i.title}</p>
                      <button className="openRow" onClick={() => select(i, true, s.id)}>
                        <img src={i.detail} />
                        {!grid && i.title}
                        <span>
                          {supports(i) ? '试穿同款' : '查看单品'} <ArrowUpRight />
                        </span>
                      </button>
                    </article>
                  )
                })}
              </section>
              {!visible.length && (
                <button className="more" onClick={() => (hidden.length ? hide([]) : list())}>
                  {hidden.length ? '重新浏览' : '浏览商品'}
                </button>
              )}
            </>
          )}
          {![2, 7].includes(p) && bar}
          {(edit || p === 8) && designModal}
          {checkout && (
            <Dialog title="选择可报价商品" close={() => buy(false)}>
              <p>
                当前为试穿样衣，未绑定商家商品。请重新选择可报价款式，颜色与工艺以商家目录为准。
              </p>
              <button className="forest" onClick={() => list()}>
                浏览可报价商品
              </button>
            </Dialog>
          )}
          {guide && (
            <Dialog title="尺码指南" close={() => help(false)}>
              当前可选尺码为 {item?.sizes.join(' / ')}。暂无实测尺寸表，请以商品吊牌为准。
            </Dialog>
          )}
          {search && (
            <Dialog title="搜索商品" close={() => find(false)}>
              <form
                className="searchForm"
                onSubmit={(e) => {
                  e.preventDefault()
                  list('', -1, query)
                }}
              >
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => q(e.target.value)}
                  placeholder="款式、颜色或品类"
                />
                <button>
                  <Search />
                </button>
              </form>
            </Dialog>
          )}
        </>
      )}
      {!stage && <small className="demo-note">演示环境 · 样衣与价格仅供体验</small>}
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
    </div>
  )
  function customState(i: number) {
    return !!i === ward ? 'page' : undefined
  }
}
