import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearPreferences,
  deleteFavorite,
  getPreferences,
  listFavorites,
  ProfileApiError,
  putFavorite,
  savePreferences,
} from './api'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function stubFetch() {
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  return fetch
}

describe('衣橱偏好与收藏 API', () => {
  it('读取、保存与清除偏好使用约定端点', async () => {
    const preferences = {
      colors: ['测试蓝'],
      styles: ['简约'],
      occasions: ['通勤'],
      budget_max_fen: 129900,
    }
    const fetch = stubFetch()
      .mockResolvedValueOnce(Response.json(preferences))
      .mockResolvedValueOnce(Response.json(preferences, { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))

    await expect(getPreferences()).resolves.toEqual(preferences)
    await expect(savePreferences(preferences)).resolves.toEqual(preferences)
    await expect(clearPreferences()).resolves.toBeUndefined()

    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/me/profile',
      '/api/v1/me/profile',
      '/api/v1/me/profile',
    ])
    expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual([
      undefined,
      'PUT',
      'DELETE',
    ])
    expect(fetch.mock.calls.every(([, init]) => init?.credentials === 'same-origin')).toBe(true)
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual(preferences)
  })

  it('收藏列表、新增与取消对目标编号做转义', async () => {
    const favorite = {
      kind: 'scene' as const,
      target_id: 's/1',
      created_at: '2026-12-18T00:00:00Z',
    }
    const fetch = stubFetch()
      .mockResolvedValueOnce(Response.json({ items: [favorite], next_cursor: null }))
      .mockResolvedValueOnce(Response.json(favorite, { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))

    await expect(listFavorites('scene')).resolves.toEqual([favorite])
    await expect(putFavorite('scene', 's/1')).resolves.toEqual(favorite)
    await expect(deleteFavorite('scene', 's/1')).resolves.toBeUndefined()

    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/me/favorites?kind=scene',
      '/api/v1/me/favorites/scene/s%2F1',
      '/api/v1/me/favorites/scene/s%2F1',
    ])
    expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual([
      undefined,
      'PUT',
      'DELETE',
    ])
  })

  it('服务端错误映射为带 code 的异常', async () => {
    stubFetch().mockResolvedValueOnce(
      Response.json({ code: 'LOGIN_REQUIRED', message: '请先建立匿名会话' }, { status: 401 }),
    )
    const error = await getPreferences().catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(ProfileApiError)
    expect(error).toMatchObject({ code: 'LOGIN_REQUIRED' })
  })
})
