import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GitManager } from '../../src/main/modules/git/git'

describe('GitManager checkpoints', () => {
  it('snapshots and restores without touching the user branch or index', async () => {
    const git = new GitManager()
    const root = mkdtempSync(join(tmpdir(), 'kaiide-git-'))
    await git.init(root)
    writeFileSync(join(root, 'a.txt'), 'one\n')
    execFileSync('git', ['add', 'a.txt'], { cwd: root })
    const stagedBefore = execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: root }).toString()

    const cp = await git.createCheckpoint('p1', root, 'first', 'user')
    expect(cp.ref).toMatch(/^refs\/kaiide\/checkpoints\//)

    writeFileSync(join(root, 'a.txt'), 'two\n')
    writeFileSync(join(root, 'b.txt'), 'new\n')
    const changes = await git.changesSince(root, cp.commit)
    expect(changes.map((c) => `${c.kind}:${c.file}`).sort()).toEqual(['created:b.txt', 'modified:a.txt'])

    const { safety } = await git.restore('p1', root, cp)
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('one\n')
    expect(existsSync(join(root, 'b.txt'))).toBe(false)
    // The user's staging area is untouched.
    expect(execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: root }).toString()).toBe(stagedBefore)

    // The restore itself can be undone from the safety checkpoint.
    await git.restore('p1', root, safety)
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('two\n')
    expect(readFileSync(join(root, 'b.txt'), 'utf8')).toBe('new\n')
  })
})
