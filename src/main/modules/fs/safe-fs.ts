import { promises as fsp, realpathSync, existsSync } from 'node:fs'
import { dirname, isAbsolute, join, normalize, relative, resolve, sep, basename } from 'node:path'
import { UserError } from '../../lib/errors'
import { isSensitivePath } from '../security/secrets'

// File System Manager. Every project file operation made by the agent, the static server or
// the analyzer goes through a SafeFs bound to one project root. It blocks:
//   - path traversal (`..`, absolute paths outside the root)
//   - symlink escapes (realpath of the target or its nearest existing parent must stay inside)
//   - writes into .git and other protected locations
//   - reads of credential files (.env, keys) unless explicitly allowed

export const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.astro',
  '.turbo',
  '.cache',
  '.parcel-cache',
  'coverage',
  '.venv',
  'venv',
  '__pycache__',
  'target',
  '.gradle',
  '.idea',
  '.dart_tool',
  'Pods',
  'DerivedData',
  '.kaiide'
])

const PROTECTED_WRITE_PREFIXES = ['.git/', '.git\\']

export interface ListedFile {
  path: string // project-relative, forward slashes
  size: number
  isDir: boolean
}

export class SafeFs {
  readonly root: string

  constructor(root: string) {
    if (!isAbsolute(root)) throw new UserError('Project root must be an absolute path')
    this.root = realpathSync(root)
  }

  /** Resolve a project-relative path. Throws when it leaves the project. */
  resolve(relPath: string): string {
    if (typeof relPath !== 'string') throw new UserError('Path must be a string')
    if (relPath.includes('\0')) throw new UserError('Invalid path')
    const cleaned = relPath.trim() === '' ? '.' : relPath.trim()
    const candidate = isAbsolute(cleaned) ? normalize(cleaned) : resolve(this.root, cleaned)
    if (!this.isInside(candidate)) throw new UserError(`Path is outside the project: ${relPath}`)
    // Symlink escape: check the realpath of the deepest existing ancestor.
    let probe = candidate
    while (!existsSync(probe)) {
      const parent = dirname(probe)
      if (parent === probe) break
      probe = parent
    }
    const real = realpathSync(probe)
    if (!this.isInside(real)) throw new UserError(`Path escapes the project through a link: ${relPath}`)
    return candidate
  }

  rel(absPath: string): string {
    return relative(this.root, absPath).split(sep).join('/') || '.'
  }

  private isInside(p: string): boolean {
    const r = relative(this.root, p)
    return r === '' || (!r.startsWith('..') && !isAbsolute(r))
  }

  assertWritable(relPath: string): string {
    const abs = this.resolve(relPath)
    const r = this.rel(abs)
    if (r === '.' || PROTECTED_WRITE_PREFIXES.some((p) => r === p.slice(0, -1) || r.startsWith(p))) {
      throw new UserError(`KAIIDE does not let the agent change ${r}`)
    }
    return abs
  }

  async readText(relPath: string, opts: { allowSensitive?: boolean; maxBytes?: number } = {}): Promise<string> {
    const abs = this.resolve(relPath)
    if (!opts.allowSensitive && isSensitivePath(this.rel(abs))) {
      throw new UserError(`${this.rel(abs)} may contain secrets, so KAIIDE does not read it into AI context.`)
    }
    const stat = await fsp.stat(abs)
    if (stat.isDirectory()) throw new UserError(`${relPath} is a folder`)
    const max = opts.maxBytes ?? 512 * 1024
    if (stat.size > max) throw new UserError(`${relPath} is ${Math.round(stat.size / 1024)} KB, above the ${Math.round(max / 1024)} KB read limit`)
    const buf = await fsp.readFile(abs)
    if (buf.includes(0)) throw new UserError(`${relPath} is a binary file`)
    return buf.toString('utf8')
  }

  async writeText(relPath: string, content: string): Promise<{ created: boolean; previous: string | null }> {
    const abs = this.assertWritable(relPath)
    let previous: string | null = null
    try {
      previous = await fsp.readFile(abs, 'utf8')
    } catch {
      previous = null
    }
    await fsp.mkdir(dirname(abs), { recursive: true })
    // Re-check after mkdir in case a parent was swapped for a link meanwhile.
    this.resolve(relPath)
    await fsp.writeFile(abs, content, 'utf8')
    return { created: previous === null, previous }
  }

  async remove(relPath: string): Promise<void> {
    const abs = this.assertWritable(relPath)
    const stat = await fsp.lstat(abs)
    if (stat.isDirectory()) await fsp.rm(abs, { recursive: true })
    else await fsp.unlink(abs)
  }

  async exists(relPath: string): Promise<boolean> {
    try {
      await fsp.access(this.resolve(relPath))
      return true
    } catch {
      return false
    }
  }

  /** Walk the project, skipping dependency/build folders. */
  async list(relDir = '.', opts: { maxDepth?: number; maxEntries?: number; includeDirs?: boolean } = {}): Promise<{ files: ListedFile[]; truncated: boolean }> {
    const maxDepth = opts.maxDepth ?? 12
    const maxEntries = opts.maxEntries ?? 20000
    const start = this.resolve(relDir)
    const files: ListedFile[] = []
    let truncated = false
    const walk = async (dir: string, depth: number): Promise<void> => {
      if (truncated) return
      let entries: import('node:fs').Dirent[]
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      entries.sort((a, b) => a.name.localeCompare(b.name))
      for (const e of entries) {
        if (files.length >= maxEntries) {
          truncated = true
          return
        }
        const abs = join(dir, e.name)
        if (e.isSymbolicLink()) continue // never follow links while scanning
        if (e.isDirectory()) {
          if (IGNORED_DIRS.has(e.name)) continue
          if (opts.includeDirs) files.push({ path: this.rel(abs), size: 0, isDir: true })
          if (depth < maxDepth) await walk(abs, depth + 1)
        } else if (e.isFile()) {
          let size = 0
          try {
            size = (await fsp.stat(abs)).size
          } catch {
            /* vanished */
          }
          files.push({ path: this.rel(abs), size, isDir: false })
        }
      }
    }
    await walk(start, 0)
    return { files, truncated }
  }
}

export function safeProjectName(name: string): string {
  const cleaned = basename(name)
    .replace(/[^a-zA-Z0-9._ -]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .toLowerCase()
  if (!cleaned || cleaned === '.' || cleaned === '..') throw new UserError('Choose a project name with letters or numbers')
  return cleaned.slice(0, 64)
}
