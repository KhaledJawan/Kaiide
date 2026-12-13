import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { analyzeProject } from '../../src/main/modules/intelligence/analyzer'

function make(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'kaiide-an-'))
  for (const [f, c] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true })
    writeFileSync(join(root, f), c)
  }
  return root
}

describe('analyzeProject', () => {
  it('detects a static website and its HTML issues', async () => {
    const root = make({
      'index.html': '<html><head></head><body><img src="a.png"><a href="missing.html">x</a></body></html>',
      'styles.css': ':root { --brand: #e5484d; }'
    })
    const a = await analyzeProject('p', root)
    expect(a.devCommand?.kind).toBe('static')
    expect(a.routes.some((r) => r.path === '/')).toBe(true)
    expect(a.designTokens.some((t) => t.name === '--brand')).toBe(true)
    const text = a.findings.map((f) => f.title + ' ' + (f.detail ?? '')).join('\n').toLowerCase()
    expect(text).toMatch(/title/)
    expect(text).toMatch(/alt/)
  })

  it('detects a Next.js app from package.json and the app directory', async () => {
    const root = make({
      'package.json': JSON.stringify({ scripts: { dev: 'next dev' }, dependencies: { next: '15.0.0', react: '19.0.0' }, devDependencies: { tailwindcss: '4.0.0' } }),
      'app/page.tsx': 'export default function Page() { return null }',
      'app/about/page.tsx': 'export default function About() { return null }',
      'app/api/hello/route.ts': 'export async function GET() { return new Response("hi") }',
      '.env': 'SECRET_TOKEN=abc',
      '.env.example': 'SECRET_TOKEN='
    })
    const a = await analyzeProject('p', root)
    const techs = a.technologies.map((t) => t.name)
    expect(techs).toContain('Next.js')
    expect(a.devCommand).toMatchObject({ kind: 'npm-script', script: 'dev' })
    expect(a.routes.map((r) => r.path)).toEqual(expect.arrayContaining(['/', '/about']))
    expect(a.apiEndpoints.some((e) => e.path.includes('/api/hello'))).toBe(true)
    expect(a.envVarNames).toContain('SECRET_TOKEN')
    // Values never appear in the analysis.
    expect(JSON.stringify(a)).not.toContain('abc')
  })
})
