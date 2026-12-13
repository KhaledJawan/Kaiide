import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SafeFs, safeProjectName } from '../../src/main/modules/fs/safe-fs'

function project(): { root: string; fs: SafeFs } {
  const root = mkdtempSync(join(tmpdir(), 'kaiide-fs-'))
  return { root, fs: new SafeFs(root) }
}

describe('SafeFs', () => {
  it('reads and writes inside the project', async () => {
    const { fs } = project()
    const r = await fs.writeText('src/a.txt', 'hello')
    expect(r.created).toBe(true)
    expect(await fs.readText('src/a.txt')).toBe('hello')
    const again = await fs.writeText('src/a.txt', 'bye')
    expect(again).toEqual({ created: false, previous: 'hello' })
  })

  it('blocks traversal and absolute paths outside the project', async () => {
    const { fs } = project()
    expect(() => fs.resolve('../x')).toThrow(/outside/)
    expect(() => fs.resolve('/etc/passwd')).toThrow(/outside/)
    await expect(fs.writeText('a/../../x', 'no')).rejects.toThrow()
  })

  it('blocks escapes through symlinks', async () => {
    const { root, fs } = project()
    const outside = mkdtempSync(join(tmpdir(), 'kaiide-out-'))
    symlinkSync(outside, join(root, 'link'))
    expect(() => fs.resolve('link/secret.txt')).toThrow(/link/)
  })

  it('refuses writes to .git and the project root', async () => {
    const { root, fs } = project()
    mkdirSync(join(root, '.git'))
    await expect(fs.writeText('.git/config', 'x')).rejects.toThrow()
    expect(() => fs.assertWritable('.')).toThrow()
  })

  it('does not read sensitive files into AI context', async () => {
    const { root, fs } = project()
    writeFileSync(join(root, '.env'), 'TOKEN=1')
    await expect(fs.readText('.env')).rejects.toThrow(/secrets/)
    expect(await fs.readText('.env', { allowSensitive: true })).toBe('TOKEN=1')
  })

  it('makes safe folder names', () => {
    expect(safeProjectName('My Site!')).toMatch(/^[\w.-]+$/)
    expect(safeProjectName('../../etc')).not.toContain('..')
  })
})
