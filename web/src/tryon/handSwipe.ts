import type { PoseLandmark } from './garment'
import type { Hand } from './hands'
import { OneEuroFilter } from './oneEuro'

export type HandSwipeDirection = 'left' | 'right'

type Point = { x: number; y: number; timestamp: number }

/**
 * Detects one deliberate horizontal hand wave from the wrist trajectory.
 * The thresholds follow the MIT licensed HandCam-Control project, while the
 * implementation uses the HandLandmarker stream already owned by YUNGLOW.
 */
export class HandSwipeDetector {
  private anchor: Point | null = null
  private last: Point | null = null
  private cooldownUntil = 0
  private readonly xFilter = new OneEuroFilter(3.5, 0.04)
  private readonly yFilter = new OneEuroFilter(3.5, 0.04)

  update(hand: Hand | null, mirrored: boolean, timestamp: number): HandSwipeDirection | null {
    const wrist = hand?.points[0]
    if (!wrist || !this.valid(wrist) || !Number.isFinite(timestamp)) {
      this.resetTrack()
      return null
    }

    const point: Point = {
      x: this.xFilter.filter(mirrored ? 1 - wrist.x : wrist.x, timestamp),
      y: this.yFilter.filter(wrist.y, timestamp),
      timestamp,
    }
    if (!this.last || timestamp - this.last.timestamp > 280) {
      this.anchor = point
      this.last = point
      return null
    }
    this.last = point

    if (!this.anchor || timestamp < this.cooldownUntil) return null
    const elapsed = timestamp - this.anchor.timestamp
    if (elapsed > 900) {
      this.anchor = point
      return null
    }

    const dx = point.x - this.anchor.x
    const dy = Math.abs(point.y - this.anchor.y)
    const distance = Math.abs(dx)
    const speed = distance / Math.max(elapsed / 1000, 0.001)
    if (distance < 0.18 || dy > 0.2 || speed < 0.35) return null

    this.cooldownUntil = timestamp + 850
    this.anchor = point
    return dx > 0 ? 'right' : 'left'
  }

  reset(): void {
    this.resetTrack()
    this.cooldownUntil = 0
    this.xFilter.reset()
    this.yFilter.reset()
  }

  private resetTrack(): void {
    this.anchor = null
    this.last = null
  }

  private valid(point: PoseLandmark): boolean {
    return Number.isFinite(point.x) && Number.isFinite(point.y)
  }
}
