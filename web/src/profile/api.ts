export type FavoriteKind = 'scene' | 'product' | 'design' | 'advice'

export type Preferences = {
  colors: string[]
  styles: string[]
  occasions: string[]
  budget_max_fen: number | null
}

export type Favorite = {
  kind: FavoriteKind
  target_id: string
  created_at: string
}

export const emptyPreferences: Preferences = {
  colors: [],
  styles: [],
  occasions: [],
  budget_max_fen: null,
}

export class ProfileApiError extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

const mockMode = () => import.meta.env.VITE_USE_MOCK === 'true'
const preferencesKey = 'yunglow:mock-preferences'
const favoritesKey = 'yunglow:mock-favorites'

function readMock<Result>(key: string, fallback: Result): Result {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as Result) : fallback
  } catch {
    return fallback
  }
}

function writeMock(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // 存储不可用时仅影响演示模式的本地记忆。
  }
}

async function request<Result>(path: string, init?: RequestInit): Promise<Result> {
  const response = await fetch(`/api/v1${path}`, {
    credentials: 'same-origin',
    ...init,
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new ProfileApiError(typeof error?.code === 'string' ? error.code : 'REQUEST_FAILED')
  }
  if (response.status === 204) return undefined as Result
  return (await response.json()) as Result
}

export async function getPreferences(signal?: AbortSignal): Promise<Preferences> {
  if (mockMode()) return readMock(preferencesKey, emptyPreferences)
  return request<Preferences>('/me/profile', { signal })
}

export async function savePreferences(preferences: Preferences): Promise<Preferences> {
  if (mockMode()) {
    writeMock(preferencesKey, preferences)
    return preferences
  }
  return request<Preferences>('/me/profile', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(preferences),
  })
}

export async function clearPreferences(): Promise<void> {
  if (mockMode()) {
    try {
      localStorage.removeItem(preferencesKey)
    } catch {
      // 同上，仅影响演示模式。
    }
    return
  }
  await request<void>('/me/profile', { method: 'DELETE' })
}

export async function listFavorites(kind?: FavoriteKind): Promise<Favorite[]> {
  if (mockMode()) {
    const items = readMock<Favorite[]>(favoritesKey, [])
    return kind ? items.filter((item) => item.kind === kind) : items
  }
  const suffix = kind ? `?kind=${kind}` : ''
  const page = await request<{ items: Favorite[] }>(`/me/favorites${suffix}`)
  return page.items
}

export async function putFavorite(kind: FavoriteKind, targetId: string): Promise<Favorite> {
  if (mockMode()) {
    const items = readMock<Favorite[]>(favoritesKey, [])
    const existing = items.find((item) => item.kind === kind && item.target_id === targetId)
    const favorite = existing ?? {
      kind,
      target_id: targetId,
      created_at: new Date().toISOString(),
    }
    if (!existing) writeMock(favoritesKey, [...items, favorite])
    return favorite
  }
  return request<Favorite>(`/me/favorites/${kind}/${encodeURIComponent(targetId)}`, {
    method: 'PUT',
  })
}

export async function deleteFavorite(kind: FavoriteKind, targetId: string): Promise<void> {
  if (mockMode()) {
    const items = readMock<Favorite[]>(favoritesKey, [])
    writeMock(
      favoritesKey,
      items.filter((item) => !(item.kind === kind && item.target_id === targetId)),
    )
    return
  }
  await request<void>(`/me/favorites/${kind}/${encodeURIComponent(targetId)}`, {
    method: 'DELETE',
  })
}
