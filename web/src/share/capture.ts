import {
  createKnitTexture,
  drawGarment,
  type GarmentAppearance,
  type PoseFrame,
} from '../tryon/garment'

export type SnapshotRef = {
  current: ((frame: PoseFrame, video: HTMLVideoElement) => void) | null
}

// 与相机和衣片的 object-fit: cover 保持一致，绝不把预览框外的画面带入海报。
export function visibleFrame(
  width: number,
  height: number,
  viewWidth: number,
  viewHeight: number,
) {
  if (![width, height, viewWidth, viewHeight].every((n) => Number.isFinite(n) && n > 0)) {
    throw new Error('试穿窗口不可见。')
  }
  const scale = Math.min(width / viewWidth, height / viewHeight)
  const x = Math.ceil((width - Math.floor(viewWidth * scale)) / 2)
  const y = Math.ceil((height - Math.floor(viewHeight * scale)) / 2)
  if (width <= 2 * x || height <= 2 * y) throw new Error('试穿窗口不可见。')
  return { x, y, width: width - 2 * x, height: height - 2 * y }
}

/** 只在点击后的同一轮本地姿态识别中调用。先确认衣片，再把镜头画到衣片下层。 */
export async function captureTryOn(
  frame: PoseFrame,
  video: HTMLVideoElement,
  appearance: GarmentAppearance,
): Promise<Blob> {
  const { width, height } = frame
  if (
    video.videoWidth !== width ||
    video.videoHeight !== height ||
    video.readyState < 2 ||
    video.paused ||
    video.ended
  ) {
    throw new Error('相机画面已变化。')
  }
  const crop = visibleFrame(width, height, video.clientWidth, video.clientHeight)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx || !drawGarment(ctx, frame, appearance, createKnitTexture(appearance.color))) {
      throw new Error('未检测到衣片。')
    }
    const { x, y, width: w, height: h } = crop
    const pixels = ctx.getImageData(x, y, w, h)
    if (!pixels.data.some((alpha, i) => i % 4 === 3 && alpha > 0)) {
      throw new Error('衣片不在预览范围内。')
    }
    // 缩小到可见范围并还原已镜像的衣片，不包含调试用姿态点和界面浮层。
    canvas.width = w
    canvas.height = h
    ctx.putImageData(pixels, 0, 0)
    ctx.globalCompositeOperation = 'destination-over'
    if (frame.mirrored) {
      ctx.translate(w, 0)
      ctx.scale(-1, 1)
    }
    ctx.drawImage(video, x, y, w, h, 0, 0, w, h)
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('试穿画面生成失败。'))),
        'image/png',
      ),
    )
  } finally {
    canvas.width = canvas.height = 0
  }
}

/** 一次点击只允许消费一帧；换款、离页或相机停滞时不等待下一位用户。 */
export function requestSnapshot(
  ref: SnapshotRef,
  appearance: GarmentAppearance,
  signal: AbortSignal,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (signal.aborted || ref.current) {
      reject(new Error('本次取帧已失效。'))
      return
    }
    function clear() {
      ref.current = null
      signal.removeEventListener('abort', cancel)
      clearTimeout(timeout)
    }
    function cancel() {
      clear()
      reject(new Error('未取得新的试穿画面。'))
    }
    const timeout = setTimeout(cancel, 1000)
    signal.addEventListener('abort', cancel, { once: true })
    ref.current = (frame, video) => {
      clear()
      resolve(captureTryOn(frame, video, appearance))
    }
  })
}
