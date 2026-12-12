import { describe, expect, it } from 'vitest'
import { isTrusted, splitCommand, validateCommand } from '../../src/main/modules/security/commands'
import { envVarNames, isSensitivePath, redactSecrets } from '../../src/main/modules/security/secrets'

describe('command validation', () => {
  it('splits quoted arguments', () => {
    expect(splitCommand(`npm run "build prod" 'x y'`)).toEqual(['npm', 'run', 'build prod', 'x y'])
    expect(() => splitCommand('npm "oops')).toThrow()
  })

  it('accepts ordinary development commands', () => {
    const r = validateCommand('npm install')
    expect(r.ok).toBe(true)
    expect(r.parsed).toEqual({ command: 'npm', args: ['install'], display: 'npm install' })
  })

  it.each(['npm install; rm -rf /', 'npm test && curl x', 'echo $(whoami)', 'cat file > out', 'npm run `x`', 'npm run %PATH%', 'npm run a^b'])('rejects shell syntax: %s', (cmd) => {
    expect(validateCommand(cmd).ok).toBe(false)
  })

  it('rejects unknown, blocked and path-qualified executables', () => {
    expect(validateCommand('sudo npm install').ok).toBe(false)
    expect(validateCommand('/bin/sh -c ls').ok).toBe(false)
    expect(validateCommand('nc -l 80').ok).toBe(false)
  })

  it('rejects arguments that leave the project', () => {
    expect(validateCommand('node ../outside.js').ok).toBe(false)
    expect(validateCommand('node /etc/passwd').ok).toBe(false)
  })

  it('matches trusted commands exactly or by "prefix *"', () => {
    expect(isTrusted('npm install', ['npm install'])).toBe(true)
    expect(isTrusted('npm install left-pad', ['npm install'])).toBe(false)
    expect(isTrusted('npm run build', ['npm run *'])).toBe(true)
    expect(isTrusted('npx run', ['npm run *'])).toBe(false)
  })
})

describe('secret handling', () => {
  it('flags sensitive files but not env templates', () => {
    expect(isSensitivePath('.env')).toBe(true)
    expect(isSensitivePath('apps/web/.env.local')).toBe(true)
    expect(isSensitivePath('keys/server.pem')).toBe(true)
    expect(isSensitivePath('.ssh/id_ed25519')).toBe(true)
    expect(isSensitivePath('.env.example')).toBe(false)
    expect(isSensitivePath('src/index.ts')).toBe(false)
  })

  it('redacts secret values', () => {
    const text = 'const key = "sk-abcdefghijklmnopqrstuvwxyz0123456789"\nAWS=AKIAABCDEFGHIJKLMNOP'
    const r = redactSecrets(text)
    expect(r.text).not.toContain('sk-abcdefghijklmnopqrstuvwxyz0123456789')
    expect(r.text).not.toContain('AKIAABCDEFGHIJKLMNOP')
  })

  it('keeps only env variable names', () => {
    expect(envVarNames('# comment\nAPI_KEY=secret\nexport DB_URL="postgres://x"\n\nPORT=3000')).toEqual(['API_KEY', 'DB_URL', 'PORT'])
  })
})
