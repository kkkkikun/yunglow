import { describe, expect, it } from 'vitest'
import type { PoseFrame } from './garment'
import { OneEuroFilter, PoseSmoother } from './oneEuro'

describe('OneEuroFilter', () => {
  it('smooths small pose jitter and tracks a sustained movement', () => {
    const filter = new OneEuroFilter(1.2, 0.035)
    filter.filter(0.5, 0)
    const jittered = filter.filter(0.52, 33)
    expect(jittered).toBeGreaterThan(0.5)
    expect(jittered).toBeLessThan(0.52)
    const moving = filter.filter(0.8, 66)
    expect(moving).toBeGreaterThan(jittered)
    expect(moving).toBeLessThan(0.8)
  })

  it('starts fresh after reset', () => {
    const filter = new OneEuroFilter()
    filter.filter(0.1, 0)
    filter.reset()
    expect(filter.filter(0.9, 10)).toBe(0.9)
  })
})

describe('PoseSmoother', () => {
  it('smooths landmark coordinates while retaining frame metadata and confidence', () => {
    const smoother = new PoseSmoother()
    const base: PoseFrame = {
      timestamp: 0,
      width: 640,
      height: 480,
      mirrored: true,
      landmarks: [{ x: 0.4, y: 0.6, visibility: 0.9 }],
    }
    smoother.filter(base)
    const result = smoother.filter({
      ...base,
      timestamp: 33,
      landmarks: [{ ...base.landmarks[0], x: 0.42 }],
    })
    expect(result.landmarks[0].x).toBeGreaterThan(0.4)
    expect(result.landmarks[0].x).toBeLessThan(0.42)
    expect(result.landmarks[0].visibility).toBe(0.9)
    expect(result.mirrored).toBe(true)
  })
})
