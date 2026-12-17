import { Check, ImagePlus, Pipette, Plus, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import {
  colorName,
  knits,
  palette,
  setShape,
  shapes,
  styleName,
  styles,
  type Look,
} from './looks'
import { acceptedImages, localImage, pickColor } from './media'
import Dialog from './Dialog'
import GarmentPhoto from './GarmentPhoto'

type EditProps = { value: Look; change: (next: Look) => void }

export function Palette({ value, change }: EditProps) {
  const extra = !palette.some((p) => p[1] === value.color)
  return (
    <div className="palette" role="group" aria-label="颜色选择">
      {palette.map(([name, hex]) => (
        <button
          type="button"
          className="color"
          key={hex}
          title={name}
          aria-label={name}
          aria-pressed={value.color === hex}
          onClick={() => change({ ...value, color: hex })}
        >
          <span style={{ backgroundColor: hex }}>
            {value.color === hex && (
              <Check
                strokeWidth={2.25}
                color={parseInt(hex.slice(3, 5), 16) > 159 ? '#766e61' : 'white'}
              />
            )}
          </span>
        </button>
      ))}
      <label className={'color custom-color ' + (extra ? 'extra' : '')} title="自选颜色">
        <span style={extra ? { backgroundColor: value.color } : {}}>
          {extra ? (
            <Check color={parseInt(value.color.slice(3, 5), 16) > 159 ? '#766e61' : 'white'} />
          ) : (
            <Plus />
          )}
        </span>
        <input
          type="color"
          value={value.color}
          aria-label="自选颜色"
          onChange={(e) => change({ ...value, color: e.currentTarget.value })}
        />
      </label>
    </div>
  )
}

export default function Editor({
  look,
  close,
  apply,
}: {
  look: Look
  close: () => void
  apply: (next: Look, save: boolean) => void
}) {
  const [draft, setDraft] = useState(look)
  const input = useRef<HTMLInputElement>(null)
  const [reference, setReference] = useState<HTMLCanvasElement | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [save, setSave] = useState(false)
  function patch(update: Partial<Look>) {
    setDraft((current) => ({ ...current, ...update }))
  }
  async function importFile(file: File) {
    setError('')
    setBusy(true)
    try {
      const image = await localImage(file, 800)
      const color = pickColor(image)
      setReference(image)
      if (color) patch({ color })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '无法读取参考图')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog title="自定义款式" close={close} wide>
      <div className="edit-grid">
        <div className="edit-images">
          <div className="edit-preview">
            <GarmentPhoto
              shape={draft.shape}
              color={draft.color}
              className="edit-garment-photo"
            />
            <span>
              {colorName(draft.color)} · {draft.knit} · 商品实拍待接入
            </span>
          </div>
          <div className="reference">
            <input
              hidden
              ref={input}
              aria-label="上传款式参考图"
              type="file"
              accept={acceptedImages}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0]
                e.currentTarget.value = ''
                if (file) void importFile(file)
              }}
            />
            {reference ? (
              <div className="reference-image">
                <button
                  type="button"
                  className="sample-pick"
                  title="点选参考图上的颜色"
                  aria-label="点选图片取色"
                  onClick={(e) => {
                    const rect = reference.getBoundingClientRect()
                    if (
                      e.detail &&
                      (e.clientX < rect.left ||
                        e.clientX > rect.right ||
                        e.clientY < rect.top ||
                        e.clientY > rect.bottom)
                    )
                      return
                    const color =
                      e.detail === 0
                        ? pickColor(reference)
                        : pickColor(
                            reference,
                            (e.clientX - rect.left) / rect.width,
                            (e.clientY - rect.top) / rect.height,
                          )
                    if (color) patch({ color })
                  }}
                  ref={(button) => {
                    if (button) button.replaceChildren(reference)
                  }}
                />
                <button
                  type="button"
                  aria-label="移除参考图"
                  className="tool"
                  onClick={() => setReference(null)}
                >
                  <Trash2 />
                </button>
                <small>
                  <Pipette /> 点图取色
                </small>
              </div>
            ) : (
              <button
                type="button"
                className="import"
                onClick={() => input.current?.click()}
                disabled={busy}
              >
                <ImagePlus /> {busy ? '正在读取…' : '导入服装参考图'}
                <small>JPG / PNG / WebP</small>
              </button>
            )}
          </div>
        </div>
        <form
          className="edit-fields"
          onSubmit={(e) => {
            e.preventDefault()
            apply(
              { ...draft, name: draft.name.trim(), embroidery: draft.embroidery.trim() },
              save,
            )
          }}
        >
          <p className="muted">
            参考图目前用于取色和人工确认款式，自动识别接口待接入。图片仅在本机处理。
          </p>
          {error && <p role="alert">{error}</p>}
          <div className="pair">
            <label>
              款式名称
              <input
                type="text"
                maxLength={24}
                placeholder={styles[draft.shape].name}
                value={draft.name}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </label>
            <label>
              基础版型
              <select
                value={draft.shape}
                onChange={(e) =>
                  setDraft({
                    ...setShape(draft, e.target.value as Look['shape']),
                    name: draft.name,
                  })
                }
              >
                {shapes.map((key) => (
                  <option key={key} value={key}>
                    {styles[key].short}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div>
            <p className="group-title">
              颜色 <span>{colorName(draft.color)}</span>
            </p>
            <Palette value={draft} change={setDraft} />
          </div>
          <div>
            <p className="group-title">织纹</p>
            <div className="choices" role="group" aria-label="织纹">
              {knits.map((k) => (
                <button
                  type="button"
                  key={k}
                  aria-pressed={k === draft.knit}
                  onClick={() => patch({ knit: k })}
                >
                  {k}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="group-title">左胸刺绣</p>
            <div className="pair">
              <button
                type="button"
                className="outline"
                aria-pressed={draft.leaf}
                onClick={() => patch({ leaf: !draft.leaf, embroidery: '' })}
              >
                {draft.leaf && <Check />}叶纹
              </button>
              <input
                aria-label="刺绣文字"
                type="text"
                value={draft.embroidery}
                maxLength={8}
                placeholder="或输入文字，最多 8 字"
                onChange={(e) => patch({ leaf: false, embroidery: e.target.value })}
              />
            </div>
          </div>
          <label className="checkbox">
            <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
            同时收藏方案（不含原图）
          </label>
          <button
            className="primary"
            type="submit"
            disabled={busy}
            title={'试穿' + styleName(draft)}
          >
            应用方案
          </button>
        </form>
      </div>
    </Dialog>
  )
}
