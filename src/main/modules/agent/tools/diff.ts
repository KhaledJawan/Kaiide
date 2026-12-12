// Small line diff (LCS) used for approval previews and change statistics. Bounded so a huge
// file cannot stall the main process.

export interface LineDiff {
  additions: number
  deletions: number
  text: string
}

export function lineDiff(before: string, after: string, file: string, maxLines = 4000): LineDiff {
  const a = before === '' ? [] : before.split('\n')
  const b = after === '' ? [] : after.split('\n')
  if (a.length > maxLines || b.length > maxLines) {
    return { additions: b.length, deletions: a.length, text: `--- ${file}\n+++ ${file}\n(file too large for an inline diff: ${a.length} -> ${b.length} lines)` }
  }
  const n = a.length
  const m = b.length
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
    }
  }
  const lines: string[] = []
  let i = 0
  let j = 0
  let additions = 0
  let deletions = 0
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      lines.push(` ${a[i]}`)
      i++
      j++
    } else if (j < m && (i >= n || dp[i]![j + 1]! >= dp[i + 1]![j]!)) {
      lines.push(`+${b[j]}`)
      additions++
      j++
    } else {
      lines.push(`-${a[i]}`)
      deletions++
      i++
    }
  }
  // Collapse unchanged runs to 3 lines of context.
  const out: string[] = [`--- ${file}`, `+++ ${file}`]
  let k = 0
  while (k < lines.length) {
    if (lines[k]!.startsWith(' ')) {
      let end = k
      while (end < lines.length && lines[end]!.startsWith(' ')) end++
      const run = end - k
      if (run > 7) {
        if (k > 0) out.push(...lines.slice(k, k + 3))
        out.push(`@@ ${run - (k > 0 ? 3 : 0) - (end < lines.length ? 3 : 0)} unchanged lines @@`)
        if (end < lines.length) out.push(...lines.slice(end - 3, end))
      } else out.push(...lines.slice(k, end))
      k = end
    } else {
      out.push(lines[k]!)
      k++
    }
  }
  return { additions, deletions, text: out.join('\n') }
}
