import { useEffect, useRef, useState } from 'react'
import { FileText, ImagePlus, Trash2 } from 'lucide-react'
import Dialog from './Dialog'
import { acceptedImages, localImage } from './media'
import './design-input.css'

type InputMode = 'image' | 'text'
export type DesignInput = {
  mode: InputMode
  description: string
  fileName: string
  file: File | null
}

export default function Editor({
  close,
  submit,
  initialValue,
}: {
  close: () => void
  submit: (request: DesignInput) => void
  initialValue: DesignInput | null
}) {
  const [mode, setMode] = useState<InputMode>(initialValue?.mode ?? 'image')
  const [description, setDescription] = useState(initialValue?.description ?? '')
  const [fileName, setFileName] = useState(initialValue?.fileName ?? '')
  const [file, setFile] = useState<File | null>(initialValue?.file ?? null)
  const [preview, setPreview] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview)
    },
    [preview],
  )

  async function importFile(file: File) {
    setError('')
    if (file.size > 16 * 1024 * 1024) {
      setError('图片需小于 16 MB')
      return
    }
    setBusy(true)
    try {
      const canvas = await localImage(file, 1200)
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (value) => (value ? resolve(value) : reject(new Error('图片暂时无法预览'))),
          'image/webp',
        ),
      )
      setFile(new File([blob], file.name, { type: 'image/webp' }))
      setFileName(file.name)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '图片无法读取，请换一张图片')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title="灵感定制" close={close} wide>
      <div className="design-input">
        <p className="design-input-lead">上传一张参考图片，或描述你想要的羊绒单品。</p>
        <div className="design-input-tabs" role="tablist" aria-label="定制输入方式">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'image'}
            onClick={() => setMode('image')}
          >
            <ImagePlus size={17} /> 上传图片
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'text'}
            onClick={() => setMode('text')}
          >
            <FileText size={17} /> 文字描述
          </button>
        </div>
        {mode === 'image' ? (
          <div className="design-upload">
            <input
              ref={input}
              hidden
              type="file"
              accept={acceptedImages}
              aria-label="上传定制参考图片"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0]
                event.currentTarget.value = ''
                if (file) void importFile(file)
              }}
            />
            {preview ? (
              <div className="design-upload-preview">
                <img src={preview} alt="本机参考图片预览" />
                <button
                  type="button"
                  className="tool"
                  aria-label="移除参考图片"
                  onClick={() => {
                    setPreview('')
                    setFileName('')
                    setFile(null)
                  }}
                >
                  <Trash2 />
                </button>
                <span>{fileName}</span>
              </div>
            ) : (
              <button
                type="button"
                className="design-upload-button"
                onClick={() => input.current?.click()}
                disabled={busy}
              >
                <ImagePlus size={25} />
                <strong>{busy ? '正在读取图片…' : '选择一张参考图片'}</strong>
                <span>JPG、PNG 或 WebP，16 MB 以内</span>
              </button>
            )}
            {error && <p role="alert">{error}</p>}
          </div>
        ) : (
          <label className="design-description">
            款式描述
            <textarea
              value={description}
              maxLength={500}
              rows={7}
              placeholder="例如：燕麦色中长款羊绒大衣，宽松落肩，双排扣，搭配腰带。"
              onChange={(event) => setDescription(event.currentTarget.value)}
            />
            <small>{description.length} / 500 字</small>
          </label>
        )}
        <p className="design-input-note">
          内容仅保存在当前页面内存中，不会上传。定制生成接口尚未接入。
        </p>
        <div className="design-input-actions">
          <button type="button" className="outline" onClick={close}>
            返回
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || (mode === 'image' ? !preview : !description.trim())}
            onClick={() => submit({ mode, description: description.trim(), fileName, file })}
          >
            暂存参考输入
          </button>
        </div>
      </div>
    </Dialog>
  )
}
