import { useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { Search, Shuffle } from 'lucide-react'
import Dialog from './Dialog'
import { sampleCategories, type GarmentSample } from './garments'
import './garments.css'

export default function GarmentPicker({
  samples,
  selectedId,
  slot,
  close,
  choose,
  random,
}: {
  samples: GarmentSample[]
  selectedId?: string
  slot: 'top' | 'bottom' | ''
  close: () => void
  choose: (item: GarmentSample) => void
  random: () => void
}) {
  const [gender, setGender] = useState<'all' | '女款' | '男款'>('all')
  const [category, setCategory] = useState('all')
  const [color, setColor] = useState('all')
  const [query, setQuery] = useState('')
  const slots = useMemo(
    () => (slot === 'top' ? [1, 2, 3, 4, 5, 8] : slot === 'bottom' ? [6, 7] : null),
    [slot],
  )
  const categories = useMemo(() => sampleCategories(samples), [samples])
  const colors = useMemo(
    () => [...new Map(samples.map((item) => [item.colorCode, item.color])).entries()],
    [samples],
  )
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return samples.filter(
      (item) =>
        (!slots || slots.includes(item.categoryId)) &&
        (gender === 'all' || item.gender === gender) &&
        (category === 'all' || String(item.categoryId) === category) &&
        (color === 'all' || item.colorCode === color) &&
        (!needle ||
          `${item.id} ${item.design} ${item.category} ${item.color}`
            .toLowerCase()
            .includes(needle)),
    )
  }, [samples, slots, gender, category, color, query])
  const update =
    <T extends string>(setter: Dispatch<SetStateAction<T>>) =>
    (value: T) =>
      setter(value)

  return (
    <Dialog
      title={
        slot === 'top' ? '选择搭配上装' : slot === 'bottom' ? '选择搭配下装' : '选择试衣样衣'
      }
      close={close}
      wide
    >
      <div className="garment-picker">
        <div className="garment-picker-lead">
          <span>{filtered.length} 件样衣 · 8 类 · 来源于你提供的图片</span>
          {!slot && (
            <button type="button" onClick={random}>
              <Shuffle size={16} /> 随机搭配
            </button>
          )}
        </div>
        <div className="garment-picker-filters">
          <label className="garment-search">
            <Search size={17} />
            <input
              type="search"
              value={query}
              placeholder="搜索款型、编号或颜色"
              aria-label="搜索试衣样衣"
              onChange={(event) => update(setQuery)(event.currentTarget.value)}
            />
          </label>
          <select
            aria-label="筛选性别"
            value={gender}
            onChange={(event) =>
              update(setGender)(event.currentTarget.value as 'all' | '女款' | '男款')
            }
          >
            <option value="all">全部性别</option>
            <option value="女款">女款</option>
            <option value="男款">男款</option>
          </select>
          <select
            aria-label="筛选品类"
            value={category}
            onChange={(event) => update(setCategory)(event.currentTarget.value)}
          >
            <option value="all">全部品类</option>
            {categories
              .filter(([id]) => !slots || slots.includes(id))
              .map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
          </select>
          <select
            aria-label="筛选颜色"
            value={color}
            onChange={(event) => update(setColor)(event.currentTarget.value)}
          >
            <option value="all">全部颜色</option>
            {colors.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <div className="garment-grid">
          {filtered.map((item) => (
            <button
              type="button"
              key={item.id}
              className={'garment-card ' + (selectedId === item.id ? 'selected' : '')}
              aria-pressed={selectedId === item.id}
              onClick={() => choose(item)}
            >
              <span className="garment-card-image">
                <img
                  src={item.preview}
                  alt={`${item.category} · ${item.design} · ${item.color}`}
                  loading="lazy"
                />
              </span>
              <span className="garment-card-meta">
                <strong>
                  {item.category} · {item.design}款
                </strong>
                <small>
                  {item.id} · {item.gender} · {item.color}
                </small>
              </span>
              <i aria-hidden="true" style={{ backgroundColor: item.colorHex }} />
            </button>
          ))}
          {!filtered.length && (
            <p className="garment-empty">没有匹配的样衣，请调整筛选条件。</p>
          )}
        </div>
      </div>
    </Dialog>
  )
}
