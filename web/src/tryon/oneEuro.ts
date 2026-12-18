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
  private readonly filters = new Map<number, [OneEuroFilter, OneEuroFilter]>()

  filter(frame: PoseFrame): PoseFrame {
    const landmarks: PoseLandmark[] = frame.landmarks.map((point, index) => {
      let pair = this.filters.get(index)
      if (!pair) {
        pair = [new OneEuroFilter(), new OneEuroFilter()]
        this.filters.set(index, pair)
      }
      return {
        ...point,
        x: pair[0].filter(point.x, frame.timestamp),
        y: pair[1].filter(point.y, frame.timestamp),
      }
    })
    for (const index of this.filters.keys()) {
      if (index >= frame.landmarks.length) this.filters.delete(index)
    }
    return { ...frame, landmarks }
  }

  reset(): void {
    this.filters.clear()
  }
}
