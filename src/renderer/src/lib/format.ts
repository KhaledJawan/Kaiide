export function bytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '–'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let v = n
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}

export function ago(ts: number | null | undefined, now = Date.now()): string {
  if (!ts) return '–'
  const s = Math.max(0, Math.round((now - ts) / 1000))
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  if (d === 1) return 'yesterday'
  if (d < 14) return `${d} days ago`
  return new Date(ts).toLocaleDateString()
}

export function clock(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function shortPath(p: string): string {
  const home = p.match(/^(\/Users\/[^/]+|\/home\/[^/]+|[A-Z]:\\Users\\[^\\]+)/)
  return home ? '~' + p.slice(home[0].length) : p
}

/** Display name of a stored model reference ("anthropic::claude-opus-5-5" -> "claude-opus-5-5"). */
export function modelLabel(ref: string | null | undefined): string {
  if (!ref) return ''
  const i = ref.indexOf('::')
  return i > 0 ? ref.slice(i + 2) : ref
}

/** Provider id of a stored model reference; bare names are local Ollama models. */
export function modelProvider(ref: string | null | undefined): string {
  if (!ref) return 'ollama'
  const i = ref.indexOf('::')
  return i > 0 ? ref.slice(0, i) : 'ollama'
}
