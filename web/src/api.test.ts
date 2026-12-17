import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadExperience, productSkus, revokeExperience } from './api'

describe('本地体验数据', () => {
  it('只在显式开发开关打开时读取隔离样例', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'true')
    const result = await loadExperience()
    expect(result.products).toHaveLength(83)
    expect(
      result.products.filter((product) => product.product_id.startsWith('demo-')),
    ).toHaveLength(82)
    expect(result.scenes.length).toBeGreaterThan(0)
    expect(productSkus(result.products)).toHaveLength(84)
    vi.unstubAllEnvs()
  })
})

describe('现场会话撤销', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('真实环境使用同源 DELETE 撤销会话，失败时交给现场页保持锁定', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'false')
    const request = vi.fn().mockResolvedValueOnce(new Response(null, { status: 204 }))
    request.mockResolvedValueOnce(new Response(null, { status: 503 }))
    vi.stubGlobal('fetch', request)

    await expect(revokeExperience()).resolves.toBeUndefined()
    expect(request).toHaveBeenCalledWith('/api/v1/sessions', { method: 'DELETE' })
    await expect(revokeExperience()).rejects.toThrow('旧体验会话撤销失败')
  })

  it('隔离样例模式不向 API 发起撤销请求', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'true')
    const request = vi.fn()
    vi.stubGlobal('fetch', request)

    await revokeExperience()
    expect(request).not.toHaveBeenCalled()
  })
})
