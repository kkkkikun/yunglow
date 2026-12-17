import { describe, expect, it, vi } from 'vitest'
import { loadExperience, productSkus } from './api'

describe('本地体验数据', () => {
  it('只在显式开发开关打开时读取隔离样例', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'true')
    const result = await loadExperience()
    expect(result.products).toHaveLength(1)
    expect(result.scenes.length).toBeGreaterThan(0)
    expect(productSkus(result.products)).toHaveLength(2)
    vi.unstubAllEnvs()
  })
})
