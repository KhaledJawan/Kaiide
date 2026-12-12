// Command validation. Model-generated commands are parsed into argv and run without a shell,
// so shell metacharacters are rejected outright instead of being escaped.

export interface ParsedCommand {
  command: string
  args: string[]
  display: string
}

export interface CommandCheck {
  ok: boolean
  reason: string | null
  risk: 'normal' | 'high'
  parsed: ParsedCommand | null
}

// Includes cmd.exe syntax (% and ^) because Windows runs commands through cmd.exe to resolve .cmd shims.
const SHELL_META = /[;&|<>`$(){}\n\r*?!~\\%^]/

/** Executables the agent may request. Everything still goes through the permission policy. */
const ALLOWED_EXECUTABLES = new Set([
  'npm',
  'npx',
  'pnpm',
  'yarn',
  'bun',
  'node',
  'deno',
  'tsc',
  'vite',
  'python',
  'python3',
  'pip',
  'pip3',
  'uv',
  'poetry',
  'pytest',
  'go',
  'cargo',
  'rustc',
  'dotnet',
  'java',
  'javac',
  'gradle',
  './gradlew',
  'mvn',
  'flutter',
  'dart',
  'git',
  'ls',
  'cat',
  'echo',
  'mkdir',
  'touch',
  'cp',
  'mv'
])

const BLOCKED_EXECUTABLES = new Set([
  'sudo',
  'su',
  'doas',
  'rm',
  'rmdir',
  'del',
  'format',
  'mkfs',
  'dd',
  'shutdown',
  'reboot',
  'chmod',
  'chown',
  'curl',
  'wget',
  'ssh',
  'scp',
  'nc',
  'bash',
  'sh',
  'zsh',
  'fish',
  'powershell',
  'pwsh',
  'cmd',
  'eval',
  'osascript'
])

const HIGH_RISK_ARGS: { exe: string; test: (args: string[]) => boolean; why: string }[] = [
  { exe: 'git', test: (a) => ['push', 'reset', 'clean', 'rebase', 'filter-branch', 'gc'].includes(a[0] ?? ''), why: 'changes Git history or remote state' },
  { exe: 'git', test: (a) => a[0] === 'checkout' && a.includes('--'), why: 'discards local file changes' },
  { exe: 'npm', test: (a) => ['publish', 'unpublish', 'deprecate', 'adduser', 'login', 'logout', 'token'].includes(a[0] ?? ''), why: 'acts on the npm registry account' },
  { exe: 'pnpm', test: (a) => a[0] === 'publish', why: 'publishes a package' },
  { exe: 'yarn', test: (a) => a[0] === 'publish', why: 'publishes a package' },
  { exe: 'cargo', test: (a) => a[0] === 'publish', why: 'publishes a crate' },
  { exe: 'mv', test: () => true, why: 'moves files' }
]

/** Minimal shell-words splitter supporting single and double quotes. */
export function splitCommand(input: string): string[] {
  const out: string[] = []
  let cur = ''
  let quote: '"' | "'" | null = null
  let had = false
  for (const ch of input.trim()) {
    if (quote) {
      if (ch === quote) quote = null
      else cur += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      had = true
      continue
    }
    if (/\s/.test(ch)) {
      if (cur || had) out.push(cur)
      cur = ''
      had = false
      continue
    }
    cur += ch
  }
  if (quote) throw new Error('Unclosed quote in command')
  if (cur || had) out.push(cur)
  return out
}

export function validateCommand(command: string, args: string[] = []): CommandCheck {
  let argv: string[]
  try {
    argv = args.length > 0 ? [command, ...args] : splitCommand(command)
  } catch (err) {
    return { ok: false, reason: (err as Error).message, risk: 'normal', parsed: null }
  }
  if (argv.length === 0 || !argv[0]) return { ok: false, reason: 'Empty command', risk: 'normal', parsed: null }
  for (const part of argv) {
    if (SHELL_META.test(part)) {
      return { ok: false, reason: `Shell syntax is not allowed (found in "${part}"). Run one program with plain arguments.`, risk: 'high', parsed: null }
    }
    if (part.length > 2000) return { ok: false, reason: 'Argument too long', risk: 'normal', parsed: null }
  }
  const exe = argv[0]
  const rest = argv.slice(1)
  if (exe.includes('/') && exe !== './gradlew') {
    return { ok: false, reason: 'Run programs by name, not by path', risk: 'high', parsed: null }
  }
  if (BLOCKED_EXECUTABLES.has(exe)) {
    return { ok: false, reason: `"${exe}" is blocked for the agent. Use the file tools or ask the user to run it.`, risk: 'high', parsed: null }
  }
  if (!ALLOWED_EXECUTABLES.has(exe)) {
    return { ok: false, reason: `"${exe}" is not on KAIIDE's list of development commands`, risk: 'normal', parsed: null }
  }
  if (rest.some((a) => a.startsWith('..') || /^\/(etc|usr|bin|System|Windows)/i.test(a))) {
    return { ok: false, reason: 'Arguments must stay inside the project', risk: 'high', parsed: null }
  }
  const high = HIGH_RISK_ARGS.find((h) => h.exe === exe && h.test(rest))
  const display = argv.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')
  return {
    ok: true,
    reason: high ? high.why : null,
    risk: high ? 'high' : 'normal',
    parsed: { command: exe, args: rest, display }
  }
}

/** A trusted entry matches the exact command line, or a prefix ending in " *". */
export function isTrusted(display: string, trusted: string[]): boolean {
  return trusted.some((t) => {
    const pattern = t.trim()
    if (!pattern) return false
    if (pattern.endsWith(' *')) return display === pattern.slice(0, -2) || display.startsWith(pattern.slice(0, -1))
    return display === pattern
  })
}
