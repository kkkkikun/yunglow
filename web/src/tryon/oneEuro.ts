import type { PoseFrame, PoseLandmark } from './garment'

/** Scalar One Euro filter. Time values use the same millisecond clock as PoseFrame. */
export class OneEuroFilter {
  private previousValue: number | null = null
  private previousDerivative = 0
  private previousTimestamp: number | null = null

  constructor(
    private readonly minCutoff = 1.2,
    private readonly beta = 0.035,
    private readonly derivativeCutoff = 1,
  ) {}

  filter(value: number, timestamp: number): number {
    if (!Number.isFinite(value) || !Number.isFinite(timestamp)) return value
    if (this.previousValue === null || this.previousTimestamp === null) {
      this.previousValue = value
      this.previousTimestamp = timestamp
      return value
    }
    const dt = Math.max((timestamp - this.previousTimestamp) / 1000, 0.001)
    const derivative = (value - this.previousValue) / dt
    const derivativeAlpha = this.alpha(this.derivativeCutoff, dt)
    const filteredDerivative = this.lowPass(
      derivative,
      this.previousDerivative,
      derivativeAlpha,
    )
    const cutoff = this.minCutoff + this.beta * Math.abs(filteredDerivative)
    const result = this.lowPass(value, this.previousValue, this.alpha(cutoff, dt))
    this.previousValue = result
    this.previousDerivative = filteredDerivative
    this.previousTimestamp = timestamp
    return result
  }

  reset(): void {
    this.previousValue = null
    this.previousDerivative = 0
    this.previousTimestamp = null
  }

  private alpha(cutoff: number, dt: number): number {
    const tau = 1 / (2 * Math.PI * cutoff)
    return 1 / (1 + tau / dt)
  }

  private lowPass(value: number, previous: number, alpha: number): number {
    return alpha * value + (1 - alpha) * previous
  }
}

/** Keeps one scalar filter for each point coordinate and preserves confidence values. */
export class PoseSmoother {
  private readonly depths = new Map<number, OneEuroFilter>()
  private readonly filters = new Map<number, [OneEuroFilter, OneEuroFilter]>()

  filter(frame: PoseFrame): PoseFrame {
    const landmarks: PoseLandmark[] = frame.landmarks.map((point, index) => {
      let pair = this.filters.get(index)
      if (!pair) {
        // 肘腕比躯干变化快，降低前伸时袖口拖尾。
        const cutoff = index >= 13 && index <= 22 ? 4.5 : 1.2
        pair = [new OneEuroFilter(cutoff), new OneEuroFilter(cutoff)]
        this.filters.set(index, pair)
      }
      const result = { ...point }
      if (point.z !== undefined && index >= 11 && index <= 16) {
        const depth = this.depths.get(index) ?? new OneEuroFilter(3)
        this.depths.set(index, depth)
        result.z = depth.filter(point.z, frame.timestamp)
      }
      return {
        ...result,
        x: pair[0].filter(point.x, frame.timestamp),
        y: pair[1].filter(point.y, frame.timestamp),
      }
    })
    for (const index of this.filters.keys()) {
      if (index >= frame.landmarks.length) {
        this.filters.delete(index)
        this.depths.delete(index)
      }
    }
    return { ...frame, landmarks }
  }

  reset(): void {
    this.filters.clear()
    this.depths.clear()
  }
}
