import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:net'
import { join } from 'node:path'
import type { DevCommand, LogLine, ProcessStatus, RuntimeProcess, ToolchainInfo } from '@shared/types'
import type { EventBus } from '../../lib/events'
import { newId } from '../../lib/ids'
import { UserError } from '../../lib/errors'
import { StaticServer } from './static-server'

// Runtime Manager: development servers, install/build commands and agent commands.
// Ordinary local process execution; this is NOT a sandbox. Commands run with the user's
// privileges inside the project directory, which is why each one is permission-gated.

const IS_WIN = process.platform === 'win32'
const LOG_LIMIT = 3000
const URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{2,5})[^\s'"`)]*/i
// Strip ANSI escape sequences (colours, cursor movement) from process output.
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g

interface Managed {
  info: RuntimeProcess
  child: ChildProcess | null
  server: StaticServer | null
  logs: LogLine[]
  siteRoot: string | null
}

export async function freePort(preferred?: number): Promise<number> {
  const tryPort = (port: number): Promise<number | null> =>
    new Promise((resolve) => {
      const srv = createServer()
      srv.once('error', () => resolve(null))
      srv.listen(port, '127.0.0.1', () => {
        const p = (srv.address() as import('node:net').AddressInfo).port
        srv.close(() => resolve(p))
      })
    })
  if (preferred) {
    for (let p = preferred; p < preferred + 20; p++) {
      const ok = await tryPort(p)
      if (ok) return ok
    }
  }
  const any = await tryPort(0)
  if (!any) throw new UserError('No free local port available')
  return any
}

function executable(cmd: string): string {
  if (!IS_WIN) return cmd
  return ['npm', 'npx', 'pnpm', 'yarn'].includes(cmd) ? `${cmd}.cmd` : cmd
}

export interface CommandResult {
  exitCode: number | null
  output: string
  timedOut: boolean
  cancelled: boolean
}

export class RuntimeManager {
  private procs = new Map<string, Managed>()

  constructor(private readonly bus: EventBus) {}

  list(projectId: string): RuntimeProcess[] {
    return [...this.procs.values()].filter((p) => p.info.projectId === projectId).map((p) => p.info)
  }

  get(processId: string): RuntimeProcess | undefined {
    return this.procs.get(processId)?.info
  }

  logs(processId: string, limit = 500): LogLine[] {
    const m = this.procs.get(processId)
    return m ? m.logs.slice(-limit) : []
  }

  /** The dev/static server for a project, if one is active. */
  activeServer(projectId: string): RuntimeProcess | undefined {
    return [...this.procs.values()].find(
      (p) => p.info.projectId === projectId && p.info.kind !== 'command' && ['starting', 'running', 'installing'].includes(p.info.status)
    )?.info
  }

  staticSiteRoot(projectId: string): string | null {
    const p = [...this.procs.values()].find((m) => m.info.projectId === projectId && m.info.kind === 'static-server' && m.info.status === 'running')
    return p?.siteRoot ?? null
  }

  private update(m: Managed, patch: Partial<RuntimeProcess>): void {
    m.info = { ...m.info, ...patch }
    this.bus.emit({ type: 'runtime:process', process: m.info })
  }

  private log(m: Managed, stream: LogLine['stream'], text: string): void {
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.replace(ANSI_RE, '').trimEnd()
      if (!line) continue
      const entry: LogLine = { processId: m.info.id, stream, text: line.slice(0, 4000), at: Date.now() }
      m.logs.push(entry)
      if (m.logs.length > LOG_LIMIT) m.logs.splice(0, m.logs.length - LOG_LIMIT)
      this.bus.emit({ type: 'runtime:log', line: entry })
    }
  }

  private register(projectId: string, kind: RuntimeProcess['kind'], label: string, command: string): Managed {
    const m: Managed = {
      info: { id: newId(), projectId, kind, label, command, status: 'starting', url: null, port: null, pid: null, startedAt: Date.now(), exitCode: null, error: null },
      child: null,
      server: null,
      logs: [],
      siteRoot: null
    }
    this.procs.set(m.info.id, m)
    // Keep only the last few finished processes per project.
    const finished = [...this.procs.values()].filter((p) => p.info.projectId === projectId && ['stopped', 'exited', 'error'].includes(p.info.status))
    for (const old of finished.slice(0, Math.max(0, finished.length - 10))) this.procs.delete(old.info.id)
    this.bus.emit({ type: 'runtime:process', process: m.info })
    return m
  }

  async startServer(projectId: string, root: string, dev: DevCommand | null): Promise<RuntimeProcess> {
    const existing = this.activeServer(projectId)
    if (existing) return existing
    if (!dev) throw new UserError('KAIIDE found nothing to run: no dev script in package.json and no index.html.')
    if (dev.kind === 'static') return this.startStatic(projectId, join(root, dev.root))
    if (dev.needsInstall) throw new UserError('Dependencies are not installed yet. Install them first.')
    const pm = dev.packageManager ?? 'npm'
    const port = await freePort(dev.expectedPort ?? 3000)
    const args = ['run', dev.script ?? 'dev']
    const m = this.register(projectId, 'dev-server', `${pm} run ${dev.script}`, `${pm} ${args.join(' ')}`)
    this.log(m, 'system', `Starting ${pm} ${args.join(' ')} (PORT=${port})`)
    const child = spawn(executable(pm), args, {
      cwd: root,
      env: { ...process.env, PORT: String(port), BROWSER: 'none', FORCE_COLOR: '0', NO_COLOR: '1' },
      detached: !IS_WIN,
      shell: IS_WIN,
      windowsHide: true
    })
    m.child = child
    this.update(m, { pid: child.pid ?? null })
    let detected = false
    const onData = (stream: 'stdout' | 'stderr') => (buf: Buffer) => {
      const text = buf.toString('utf8')
      this.log(m, stream, text)
      if (!detected) {
        const match = URL_RE.exec(text.replace(ANSI_RE, ''))
        if (match) {
          detected = true
          const p = Number(match[1])
          const url = `http://localhost:${p}/`
          void this.waitUntilUp(url, 20000).then((up) => {
            if (m.info.status === 'starting') this.update(m, up ? { status: 'running', url, port: p } : { status: 'running', url, port: p, error: 'Server printed a URL but did not answer yet' })
          })
        }
      }
    }
    child.stdout?.on('data', onData('stdout'))
    child.stderr?.on('data', onData('stderr'))
    child.on('error', (err) => {
      this.log(m, 'system', `Failed to start: ${err.message}`)
      this.update(m, { status: 'error', error: err.message })
    })
    child.on('exit', (code) => {
      this.log(m, 'system', `Process exited with code ${code}`)
      if (m.info.status !== 'stopped') this.update(m, { status: code === 0 ? 'exited' : 'error', exitCode: code, error: code === 0 ? null : `Exited with code ${code}` })
    })
    // Fallback: some servers do not print a URL. Probe the port we passed in.
    setTimeout(() => {
      if (!detected && m.info.status === 'starting') {
        const url = `http://localhost:${port}/`
        void this.waitUntilUp(url, 30000).then((up) => {
          if (!detected && m.info.status === 'starting') {
            detected = true
            this.update(m, up ? { status: 'running', url, port } : { status: 'error', error: 'The dev server did not report a URL. Check the logs.' })
          }
        })
      }
    }, 4000)
    return m.info
  }

  private async startStatic(projectId: string, siteRoot: string): Promise<RuntimeProcess> {
    const m = this.register(projectId, 'static-server', 'Static preview server', 'built-in static server')
    const server = new StaticServer(siteRoot)
    try {
      const port = await server.start(await freePort(4173))
      m.server = server
      m.siteRoot = siteRoot
      this.log(m, 'system', `Serving ${siteRoot} at http://localhost:${port}/`)
      this.update(m, { status: 'running', url: `http://localhost:${port}/`, port })
    } catch (err) {
      this.update(m, { status: 'error', error: (err as Error).message })
    }
    return m.info
  }

  private async waitUntilUp(url: string, timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(2000) })
        if (res.status < 500) return true
      } catch {
        /* not yet */
      }
      await new Promise((r) => setTimeout(r, 500))
    }
    return false
  }

  /** Run one validated command to completion (agent tool, install, build, tests). */
  runCommand(projectId: string, root: string, command: string, args: string[], opts: { timeoutMs: number; signal?: AbortSignal; label?: string }): Promise<CommandResult & { processId: string }> {
    const m = this.register(projectId, 'command', opts.label ?? `${command} ${args.join(' ')}`, `${command} ${args.join(' ')}`)
    this.update(m, { status: 'running' })
    this.log(m, 'system', `$ ${command} ${args.join(' ')}`)
    return new Promise((resolve) => {
      let output = ''
      let timedOut = false
      let cancelled = false
      const child = spawn(executable(command), args, {
        cwd: root,
        env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', CI: '1', BROWSER: 'none' },
        detached: !IS_WIN,
        shell: IS_WIN,
        windowsHide: true
      })
      m.child = child
      this.update(m, { pid: child.pid ?? null })
      const collect = (stream: 'stdout' | 'stderr') => (buf: Buffer) => {
        const text = buf.toString('utf8')
        output += text.replace(ANSI_RE, '')
        if (output.length > 200_000) output = output.slice(-200_000)
        this.log(m, stream, text)
      }
      child.stdout?.on('data', collect('stdout'))
      child.stderr?.on('data', collect('stderr'))
      const timer = setTimeout(() => {
        timedOut = true
        this.kill(child)
      }, opts.timeoutMs)
      const onAbort = (): void => {
        cancelled = true
        this.kill(child)
      }
      opts.signal?.addEventListener('abort', onAbort, { once: true })
      const finish = (exitCode: number | null, error?: string): void => {
        clearTimeout(timer)
        opts.signal?.removeEventListener('abort', onAbort)
        this.update(m, { status: exitCode === 0 ? 'exited' : 'error', exitCode, error: error ?? (exitCode === 0 ? null : timedOut ? 'Timed out' : cancelled ? 'Cancelled' : `Exited with code ${exitCode}`) })
        resolve({ processId: m.info.id, exitCode, output, timedOut, cancelled })
      }
      child.on('error', (err) => finish(null, err.message))
      child.on('exit', (code) => finish(code))
    })
  }

  async install(projectId: string, root: string, dev: DevCommand | null): Promise<RuntimeProcess> {
    const pm = dev?.packageManager ?? 'npm'
    const result = await this.runCommand(projectId, root, pm, ['install'], { timeoutMs: 15 * 60_000, label: `${pm} install` })
    const info = this.get(result.processId)!
    if (result.exitCode !== 0) throw new UserError(`${pm} install failed. Open the logs for details.`)
    return info
  }

  private kill(child: ChildProcess): void {
    if (child.pid === undefined || child.exitCode !== null) return
    try {
      if (IS_WIN) execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => undefined)
      else process.kill(-child.pid, 'SIGTERM')
    } catch {
      try {
        child.kill('SIGTERM')
      } catch {
        /* already gone */
      }
    }
    setTimeout(() => {
      if (child.exitCode === null && child.pid !== undefined && !IS_WIN) {
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          /* gone */
        }
      }
    }, 3000)
  }

  async stop(processId: string): Promise<void> {
    const m = this.procs.get(processId)
    if (!m) return
    this.update(m, { status: 'stopped' })
    this.log(m, 'system', 'Stopped by user')
    if (m.child) this.kill(m.child)
    if (m.server) await m.server.stop()
  }

  async stopProject(projectId: string): Promise<void> {
    for (const m of this.procs.values()) {
      if (m.info.projectId === projectId && ['starting', 'running', 'installing'].includes(m.info.status)) await this.stop(m.info.id)
    }
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.procs.keys()].map((id) => this.stop(id)))
  }

  setStatus(processId: string, status: ProcessStatus): void {
    const m = this.procs.get(processId)
    if (m) this.update(m, { status })
  }
}

/** Development tools on PATH (Dev environments screen). Versions are read, never guessed. */
export async function detectToolchains(): Promise<ToolchainInfo[]> {
  const tools: [string, string, string[]][] = [
    ['Node.js', 'node', ['--version']],
    ['npm', 'npm', ['--version']],
    ['pnpm', 'pnpm', ['--version']],
    ['Git', 'git', ['--version']],
    ['Python', IS_WIN ? 'python' : 'python3', ['--version']],
    ['Java', 'java', ['-version']],
    ['Go', 'go', ['version']],
    ['Rust', 'rustc', ['--version']],
    ['.NET', 'dotnet', ['--version']],
    ['Flutter', 'flutter', ['--version']],
    ['Docker', 'docker', ['--version']],
    ['ADB (Android)', 'adb', ['version']],
    ['Ollama CLI', 'ollama', ['--version']]
  ]
  return Promise.all(
    tools.map(
      ([name, command, args]) =>
        new Promise<ToolchainInfo>((resolve) => {
          execFile(executable(command), args, { timeout: 8000, shell: IS_WIN, windowsHide: true }, (err, stdout, stderr) => {
            if (err) return resolve({ name, command, version: null, available: false })
            const text = `${stdout}\n${stderr}`
            const v = /(\d+\.\d+(?:\.\d+)?)/.exec(text)
            resolve({ name, command, version: v?.[1] ?? text.trim().split('\n')[0]?.slice(0, 40) ?? null, available: true })
          })
        })
    )
  )
}
