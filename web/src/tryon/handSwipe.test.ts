import { describe, expect, it } from 'vitest'
import type { Hand } from './hands'
import { HandSwipeDetector } from './handSwipe'

function handAt(x: number): Hand {
  return { points: [{ x, y: 0.5 }] }
}

describe('门店挥手切款识别', () => {
  it('按镜像后的屏幕方向识别左右挥手', () => {
    const rightSwipe = new HandSwipeDetector()
    expect(rightSwipe.update(handAt(0.9), true, 100)).toBeNull()
    expect(rightSwipe.update(handAt(0.1), true, 200)).toBe('right')

    const leftSwipe = new HandSwipeDetector()
    expect(leftSwipe.update(handAt(0.1), true, 100)).toBeNull()
    expect(leftSwipe.update(handAt(0.9), true, 200)).toBe('left')
  })

  it('抑制冷却窗口内的重复触发，丢手后重置轨迹', () => {
    const detector = new HandSwipeDetector()
    expect(detector.update(handAt(0.9), true, 100)).toBeNull()
    expect(detector.update(handAt(0.1), true, 200)).toBe('right')
    expect(detector.update(handAt(0.95), true, 300)).toBeNull()
    expect(detector.update(null, true, 400)).toBeNull()
    expect(detector.update(handAt(0.1), true, 1100)).toBeNull()
    expect(detector.update(handAt(0.9), true, 1200)).toBe('left')
  })

  it('忽略无效关键点和非有限时间戳', () => {
    const detector = new HandSwipeDetector()
    expect(detector.update(handAt(Number.NaN), true, 100)).toBeNull()
    expect(detector.update(handAt(0.5), true, Number.NaN)).toBeNull()
  })
})
