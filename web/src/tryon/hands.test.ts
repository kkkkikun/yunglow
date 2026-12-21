import { describe, it, expect } from 'vitest'
import { alignHands } from './hands'
import { buildGarmentGeometry } from './garment'
import { fitPullover } from './pullover'

function seated() {
  const landmarks = Array.from({ length: 33 }, () => ({ x: 0.5, y: 1.3, visibility: 0.1 }))
  landmarks[11] = { x: 0.78, y: 0.42, visibility: 1 }
  landmarks[12] = { x: 0.22, y: 0.42, visibility: 1 }
  return { landmarks, timestamp: 0, mirrored: true, width: 640, height: 480 }
}
const hand = (x: number, label: string) => ({
  label,
  points: Array.from({ length: 21 }, () => ({ x, y: 0.32 })),
})
describe('托腮时独立找回手腕', () => {
  it('肘腕置信度丢失时袖口仍跟到下巴旁', () => {
    const frame = alignHands(seated(), [hand(0.66, 'Right')])
    const g = buildGarmentGeometry(frame)!
    const sleeve = fitPullover(frame, g.shoulderSpan, g.hips).arms.find((a) => a.id === 11)!
    expect(sleeve.wrist.y).toBeCloseTo(0.32 * 480)
    expect(sleeve.wrist.x).toBeCloseTo(0.66 * 640)
    expect(sleeve.elbow.y).toBeGreaterThan(sleeve.wrist.y)
    expect(frame.landmarks[16].visibility).toBe(0.1)
  })
  it('两只手分别匹配，不覆盖原始姿态', () => {
    const raw = seated()
    const f = alignHands(raw, [hand(0.34, 'Left'), hand(0.66, 'Right')])
    expect(f.landmarks[15].x).toBe(0.66)
    expect(f.landmarks[16].x).toBe(0.34)
    expect(raw.landmarks[15].x).toBe(0.5)
  })
  it('无手部结果时保持原姿态，人体丢失时不补衣片', () => {
    const raw = seated()
    expect(alignHands(raw, [])).toBe(raw)
    expect(
      buildGarmentGeometry(alignHands({ ...raw, landmarks: [] }, [hand(0.7, 'Right')])),
    ).toBeUndefined()
  })
})
