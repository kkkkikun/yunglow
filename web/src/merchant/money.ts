export function yuanToFen(value: string): number | null {
  const normalized = value.trim()
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(normalized)) return null
  const [yuan, fraction = ''] = normalized.split('.')
  const fen = Number(yuan) * 100 + Number((fraction + '00').slice(0, 2))
  return Number.isSafeInteger(fen) ? fen : null
}
