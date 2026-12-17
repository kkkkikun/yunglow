const STORAGE_KEY = 'yunglow:mobile-address:v1'

export type MobileAddress = { url: string | null; secure: boolean; fallback: boolean }

export function parseMobileAddress(input: string, fallback: boolean): MobileAddress {
  try {
    const target = new URL(input.trim())
    const host = target.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    const loopback =
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host === '::1' ||
      host === '0.0.0.0' ||
      /^127(?:\.\d{1,3}){0,3}$/.test(host)

    if (
      !['http:', 'https:'].includes(target.protocol) ||
      target.username ||
      target.password ||
      loopback
    ) {
      return { url: null, secure: false, fallback }
    }
    target.pathname = '/'
    target.search = ''
    target.hash = ''
    return { url: target.href, secure: target.protocol === 'https:', fallback }
  } catch {
    return { url: null, secure: false, fallback }
  }
}

export function originAddress(origin: string, configured = ''): MobileAddress {
  return parseMobileAddress(configured || origin, !configured)
}

export function loadMobileAddress() {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

export function storeMobileAddress(value: string) {
  try {
    localStorage.setItem(STORAGE_KEY, value)
    return true
  } catch {
    return false
  }
}
