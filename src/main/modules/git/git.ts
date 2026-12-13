import { execFile } from 'node:child_process'
import { promises as fsp } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Checkpoint, FileChange, GitInfo } from '@shared/types'
import { newId } from '../../lib/ids'
import { UserError } from '../../lib/errors'
import { SafeFs } from '../fs/safe-fs'

interface RunResult {
  stdout: string
  stderr: string
  code: number
}

// Identity used only for checkpoint commit objects. These commits live under refs/kaiide/
// and never move the user's branch, index or config.
const CHECKPOINT_ENV = {
  GIT_AUTHOR_NAME: 'KAIIDE',
  GIT_AUTHOR_EMAIL: 'checkpoints@kaiide.local',
  GIT_COMMITTER_NAME: 'KAIIDE',
  GIT_COMMITTER_EMAIL: 'checkpoints@kaiide.local'
}

export function runGit(cwd: string, args: string[], env: Record<string, string> = {}, timeoutMs = 60_000): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(
      'git',
      args,
      {
        cwd,
        env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
        timeout: timeoutMs,
        maxBuffer: 32 * 1024 * 1024,
        windowsHide: true
      },
      (err, stdout, stderr) => {
        const code = err ? (typeof (err as NodeJS.ErrnoException).code === 'number' ? Number((err as NodeJS.ErrnoException).code) : 1) : 0
        if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') {
          resolve({ stdout: '', stderr: 'git is not installed or not on PATH', code: 127 })
          return
        }
        resolve({ stdout: String(stdout), stderr: String(stderr), code })
      }
    )
  })
}

async function must(cwd: string, args: string[], env: Record<string, string> = {}): Promise<string> {
  const r = await runGit(cwd, args, env)
  if (r.code !== 0) throw new UserError(`git ${args[0]} failed: ${r.stderr.trim() || r.stdout.trim()}`)
  return r.stdout
}

export class GitManager {
  private available: boolean | null = null

  async gitAvailable(): Promise<boolean> {
    if (this.available === null) {
      const r = await runGit(tmpdir(), ['--version'])
      this.available = r.code === 0
    }
    return this.available
  }

  async isRepo(root: string): Promise<boolean> {
    const r = await runGit(root, ['rev-parse', '--show-toplevel'])
    if (r.code !== 0) return false
    // Only treat the project as a repo when the project root is the repo root, so we never
    // snapshot or restore files of an enclosing repository.
    const top = await fsp.realpath(r.stdout.trim()).catch(() => r.stdout.trim())
    const real = await fsp.realpath(root).catch(() => root)
    return top === real
  }

  async info(root: string): Promise<GitInfo> {
    const gitAvailable = await this.gitAvailable()
    if (!gitAvailable) return { isRepo: false, branch: null, changedFiles: [], gitAvailable }
    if (!(await this.isRepo(root))) return { isRepo: false, branch: null, changedFiles: [], gitAvailable }
    const branch = (await runGit(root, ['symbolic-ref', '--short', '-q', 'HEAD'])).stdout.trim() || null
    const status = await runGit(root, ['status', '--porcelain=v1', '-uall'])
    const changedFiles = status.stdout
      .split('\n')
      .filter(Boolean)
      .slice(0, 500)
      .map((l) => ({ status: l.slice(0, 2).trim(), file: l.slice(3) }))
    return { isRepo: true, branch, changedFiles, gitAvailable }
  }

  async init(root: string): Promise<void> {
    if (await this.isRepo(root)) return
    await must(root, ['init'])
    const ignore = join(root, '.gitignore')
    try {
      await fsp.access(ignore)
    } catch {
      await fsp.writeFile(ignore, 'node_modules/\ndist/\n.env\n.env.*\n!.env.example\n.DS_Store\n', 'utf8')
    }
  }

  async clone(url: string, target: string): Promise<void> {
    if (!/^(https:\/\/|git@|ssh:\/\/)/.test(url)) throw new UserError('Use an https:// or SSH Git URL')
    const r = await runGit(join(target, '..'), ['clone', '--', url, target], {}, 15 * 60_000)
    if (r.code !== 0) throw new UserError(`Clone failed: ${r.stderr.trim()}`)
  }

  /** Snapshot the working tree (tracked + untracked, respecting .gitignore) without touching index or branch. */
  private async snapshot(root: string, message: string): Promise<string> {
    const indexFile = join(tmpdir(), `kaiide-index-${newId()}`)
    const env = { ...CHECKPOINT_ENV, GIT_INDEX_FILE: indexFile }
    try {
      const head = (await runGit(root, ['rev-parse', '-q', '--verify', 'HEAD'])).stdout.trim()
      if (head) await must(root, ['read-tree', head], env)
      await must(root, ['add', '-A', '--', '.'], env)
      const tree = (await must(root, ['write-tree'], env)).trim()
      const args = ['commit-tree', tree, '-m', message]
      if (head) args.splice(2, 0, '-p', head)
      return (await must(root, args, env)).trim()
    } finally {
      await fsp.rm(indexFile, { force: true })
    }
  }

  async createCheckpoint(projectId: string, root: string, message: string, source: Checkpoint['source']): Promise<Checkpoint> {
    if (!(await this.gitAvailable())) throw new UserError('Git is not installed, so KAIIDE cannot create checkpoints.')
    if (!(await this.isRepo(root))) throw new UserError('Version history is off for this project. Turn it on to create checkpoints.')
    const commit = await this.snapshot(root, `KAIIDE checkpoint: ${message}`)
    const id = newId()
    const ref = `refs/kaiide/checkpoints/${Date.now()}-${id.slice(0, 8)}`
    await must(root, ['update-ref', ref, commit])
    return { id, projectId, ref, commit, message, createdAt: Date.now(), source }
  }

  /** Files that differ between a checkpoint and the current working tree. */
  async changesSince(root: string, commit: string): Promise<FileChange[]> {
    const current = await this.snapshot(root, 'KAIIDE temporary snapshot')
    return this.diff(root, commit, current)
  }

  async diff(root: string, from: string, to: string): Promise<FileChange[]> {
    const numstat = await must(root, ['diff', '--numstat', '--no-renames', from, to])
    const names = await must(root, ['diff', '--name-status', '--no-renames', from, to])
    const kinds = new Map<string, FileChange['kind']>()
    for (const line of names.split('\n').filter(Boolean)) {
      const [st, file] = line.split('\t')
      if (!file) continue
      kinds.set(file, st === 'A' ? 'created' : st === 'D' ? 'deleted' : 'modified')
    }
    return numstat
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [a, d, file = ''] = line.split('\t')
        return {
          file,
          kind: kinds.get(file) ?? 'modified',
          additions: a === '-' ? 0 : Number(a),
          deletions: d === '-' ? 0 : Number(d)
        }
      })
  }

  async fileDiff(root: string, from: string, to: string, file: string): Promise<string> {
    return must(root, ['diff', '--no-color', from, to, '--', file])
  }

  /**
   * Restore the working tree to a checkpoint. Takes a safety checkpoint first so the restore
   * itself can be undone. Only files tracked by the snapshots are touched; ignored files
   * (node_modules, .env) are left alone.
   */
  async restore(projectId: string, root: string, target: Checkpoint): Promise<{ safety: Checkpoint; changed: FileChange[] }> {
    const safety = await this.createCheckpoint(projectId, root, `Before restoring "${target.message}"`, 'restore-safety')
    const changed = await this.diff(root, target.commit, safety.commit)
    const fs = new SafeFs(root)
    // Delete files that exist now but not in the target snapshot.
    for (const c of changed) {
      if (c.kind === 'created') {
        try {
          await fs.remove(c.file)
        } catch {
          /* already gone */
        }
      }
    }
    const indexFile = join(tmpdir(), `kaiide-index-${newId()}`)
    const env = { ...CHECKPOINT_ENV, GIT_INDEX_FILE: indexFile }
    try {
      await must(root, ['read-tree', target.commit], env)
      await must(root, ['checkout-index', '-a', '-f'], env)
    } finally {
      await fsp.rm(indexFile, { force: true })
    }
    return { safety, changed }
  }
}
