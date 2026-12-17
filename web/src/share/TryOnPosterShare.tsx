import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { canSharePoster, renderPoster, sharePoster, type PosterInput } from './poster'

type ShareInput = Omit<PosterInput, 'frame'> & {
  frame: Blob | ((signal: AbortSignal) => Promise<Blob>)
}

type Generation = { phase: 'generating' } | { phase: 'ready'; file: File } | { phase: 'failed' }

function sameInput(a: ShareInput | null, b: ShareInput | null): boolean {
  if (a === null || b === null) return a === b
  return (
    a.frame === b.frame &&
    a.productPhoto === b.productPhoto &&
    a.productName === b.productName &&
    a.colorName === b.colorName &&
    a.craftName === b.craftName &&
    a.embroideryText === b.embroideryText &&
    a.brandLabel === b.brandLabel &&
    a.testMaterial === b.testMaterial
  )
}

const downloadClass = 'rounded-lg border border-current px-4 py-2 text-sm font-medium'
const actionClass = `${downloadClass} disabled:opacity-50`

function PosterPreview({ file }: { file: File }) {
  const img = useRef<HTMLImageElement>(null)
  const link = useRef<HTMLAnchorElement>(null)
  const generation = useRef(0)
  const [feedback, setFeedback] = useState<{ file: File; text: string; waiting: boolean }>()
  const currentFeedback = feedback?.file === file ? feedback : undefined
  const supportsFiles = canSharePoster(file)

  useEffect(() => {
    const url = URL.createObjectURL(file)
    const preview = img.current
    const download = link.current
    if (preview) preview.src = url
    if (download) download.href = url
    return () => {
      generation.current += 1
      if (preview?.getAttribute('src') === url) preview.removeAttribute('src')
      if (download?.getAttribute('href') === url) download.removeAttribute('href')
      URL.revokeObjectURL(url)
    }
  }, [file])

  async function openSystemShare() {
    const id = ++generation.current
    setFeedback({ file, text: '正在打开系统分享…', waiting: true })
    // 在点击处理函数内直接打开系统分享，保留浏览器的用户激活。
    const result = await sharePoster(file)
    if (generation.current !== id) return
    const messages = {
      shared: '已交给系统分享。',
      cancelled: '已取消分享。海报仍可预览或下载。',
      unsupported: '此浏览器不支持文件分享，请下载 PNG。',
      failed: '系统分享未完成，请下载 PNG 或重试。',
    }
    setFeedback({ file, text: messages[result], waiting: false })
  }

  return (
    <div className="grid gap-3">
      <img
        ref={img}
        className="max-h-96 max-w-full rounded-lg object-contain"
        alt="本地生成的试穿海报预览"
      />
      <div className="flex flex-wrap gap-2">
        {supportsFiles && (
          <button
            type="button"
            className={actionClass}
            onClick={openSystemShare}
            disabled={currentFeedback?.waiting}
          >
            系统分享
          </button>
        )}
        <a ref={link} className={downloadClass} download={file.name}>
          下载 PNG
        </a>
      </div>
      <p className="text-sm" role="status">
        {currentFeedback?.text ??
          (!supportsFiles ? '此浏览器不支持文件分享，可下载 PNG。' : '海报已生成。')}
      </p>
    </div>
  )
}

/** 拿到本地合成的试穿画面后，在试穿页挂载。 */
export function TryOnPosterShare({ input }: { input: ShareInput | null }) {
  const [selection, setSelection] = useState(() => ({
    input: input && { ...input },
    revision: 0,
  }))
  if (!sameInput(selection.input, input)) {
    // 每次选择变化都重建海报状态；返回原选择也不会恢复上一位用户的海报。
    setSelection({ input: input && { ...input }, revision: selection.revision + 1 })
  }
  return <PosterControls key={selection.revision} input={input} />
}

function PosterControls({ input }: { input: ShareInput | null }) {
  const [current, setGeneration] = useState<Generation>()
  const operation = useRef<AbortController | null>(null)

  useLayoutEffect(() => {
    return () => operation.current?.abort()
  }, [])

  async function generate() {
    if (!input) return
    operation.current?.abort()
    const controller = new AbortController()
    operation.current = controller
    setGeneration({ phase: 'generating' })
    try {
      const frame =
        typeof input.frame === 'function' ? await input.frame(controller.signal) : input.frame
      if (controller.signal.aborted) return
      const file = await renderPoster({ ...input, frame }, undefined, controller.signal)
      if (!controller.signal.aborted) setGeneration({ phase: 'ready', file })
    } catch {
      if (!controller.signal.aborted) setGeneration({ phase: 'failed' })
    } finally {
      if (operation.current === controller) operation.current = null
    }
  }

  return (
    <section className="grid gap-3" aria-label="试穿海报">
      <p className="text-sm">
        {input?.testMaterial && '隔离测试素材。'}
        海报只在本机制作，不上传试穿画面。分享与下载由你决定。
      </p>
      <div>
        <button
          type="button"
          disabled={!input || current?.phase === 'generating'}
          onClick={generate}
          className={actionClass}
        >
          {current?.phase === 'generating' ? '正在生成…' : '生成试穿海报'}
        </button>
      </div>
      {!input && <p className="text-sm">取得本地试穿画面后可生成海报。</p>}
      {current?.phase === 'failed' && (
        <p role="alert">海报生成失败，请重新获取试穿画面后重试。</p>
      )}
      {current?.phase === 'ready' && <PosterPreview file={current.file} />}
    </section>
  )
}
