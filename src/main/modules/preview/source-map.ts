import type { InspectedElement } from '@shared/types'
import { SafeFs } from '../fs/safe-fs'
import { isSensitivePath } from '../security/secrets'

// Best-effort mapping from an inspected element to source files by exact text search for its
// id, class names and text. Results are always labelled as text matches; KAIIDE does not
// claim a mapping it cannot verify.

const SOURCE = /\.(html?|jsx?|tsx?|vue|svelte|astro|css|scss|mdx?)$/

export async function findSourceCandidates(root: string, el: InspectedElement): Promise<InspectedElement['sourceCandidates']> {
  const fs = new SafeFs(root)
  const { files } = await fs.list('.', { maxEntries: 4000 })
  const needles: { text: string; reason: string; weight: number }[] = []
  if (el.id) needles.push({ text: `id="${el.id}"`, reason: `id "${el.id}"`, weight: 5 })
  if (el.id) needles.push({ text: `#${el.id}`, reason: `CSS rule for #${el.id}`, weight: 2 })
  const distinctive = el.classes.filter((c) => c.length > 3 && !/^(flex|grid|p[xytblr]?-|m[xytblr]?-|text-|bg-|w-|h-|items-|justify-|gap-|rounded|border|font-|hidden|block)/.test(c)).slice(0, 3)
  for (const c of distinctive) needles.push({ text: c, reason: `class "${c}"`, weight: 2 })
  const text = el.text.trim()
  if (text.length >= 3 && text.length <= 120) needles.push({ text, reason: 'visible text', weight: 4 })
  else if (text.length > 120) needles.push({ text: text.slice(0, 60), reason: 'visible text', weight: 3 })
  if (needles.length === 0) return []

  const scored: { file: string; line: number; reason: string; score: number }[] = []
  for (const f of files) {
    if (!SOURCE.test(f.path) || f.size > 512 * 1024 || isSensitivePath(f.path)) continue
    let content: string
    try {
      content = await fs.readText(f.path)
    } catch {
      continue
    }
    for (const n of needles) {
      const idx = content.indexOf(n.text)
      if (idx >= 0) {
        const line = content.slice(0, idx).split('\n').length
        const isMarkup = /\.(html?|jsx|tsx|vue|svelte|astro|mdx?)$/.test(f.path)
        scored.push({ file: f.path, line, reason: `${n.reason} found here`, score: n.weight + (isMarkup && n.reason !== 'CSS rule' ? 1 : 0) })
      }
    }
  }
  // Merge by file, keep best line.
  const byFile = new Map<string, { file: string; line: number; reason: string; score: number }>()
  for (const s of scored) {
    const cur = byFile.get(s.file)
    if (!cur) byFile.set(s.file, { ...s })
    else {
      cur.score += s.score
      if (s.score > 3) {
        cur.line = s.line
        cur.reason = `${s.reason}; ${cur.reason}`.slice(0, 300)
      }
    }
  }
  return [...byFile.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map(({ file, line, reason }) => ({ file, line, reason: `Text match: ${reason}` }))
}
