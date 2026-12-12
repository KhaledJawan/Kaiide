import { existsSync } from 'node:fs'
import { join, posix } from 'node:path'
import type {
  ApiEndpoint,
  DevCommand,
  Evidence,
  Finding,
  ProjectAnalysis,
  ProjectComponent,
  ProjectSection,
  ProjectType,
  RouteInfo,
  SectionId,
  StatusTone,
  Technology
} from '@shared/types'
import { SafeFs, type ListedFile } from '../fs/safe-fs'
import { envVarNames } from '../security/secrets'
import { ASSET_EXT, CONFIG_FILE_RULES, DEPENDENCY_RULES, FRAMEWORK_PORTS, LANGUAGE_BY_EXT, PYTHON_RULES } from './detectors'

// Project Intelligence Engine (Phase 1 scope): deterministic analysis only. Every finding
// carries file evidence and source "verified". AI interpretation is never mixed in here.

const SOURCE_EXT = /\.(m?[jt]sx?|cjs|vue|svelte|astro|py|html?)$/
const MAX_SCAN_BYTES = 256 * 1024

interface PackageJson {
  name?: string
  scripts?: Record<string, string>
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  workspaces?: unknown
}

const ext = (f: string): string => (f.includes('.') ? f.slice(f.lastIndexOf('.') + 1).toLowerCase() : '')
const base = (f: string): string => f.slice(f.lastIndexOf('/') + 1)
const dirOf = (f: string): string => (f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '.')

export async function analyzeProject(projectId: string, root: string): Promise<ProjectAnalysis> {
  const started = Date.now()
  const fs = new SafeFs(root)
  const { files: listed, truncated } = await fs.list('.', { maxEntries: 20000 })
  const files = listed.filter((f) => !f.isDir)
  const paths = new Set(files.map((f) => f.path))
  const findings: Finding[] = []
  const techs = new Map<string, Technology>()
  const addTech = (name: string, category: Technology['category'], evidence: Evidence, version?: string): void => {
    const existing = techs.get(name)
    if (existing) {
      if (existing.evidence.length < 5) existing.evidence.push(evidence)
      if (!existing.version && version) existing.version = version
    } else techs.set(name, { name, category, version, evidence: [evidence] })
  }
  const finding = (f: Omit<Finding, 'id' | 'source'>): void => {
    findings.push({ ...f, id: `${f.section}:${findings.length}`, source: 'verified' })
  }

  // ---------------------------------------------------------------- languages
  const langCount = new Map<string, number>()
  for (const f of files) {
    const lang = LANGUAGE_BY_EXT[ext(f.path)]
    if (lang && lang !== 'Markdown') langCount.set(lang, (langCount.get(lang) ?? 0) + 1)
  }
  const languages = [...langCount].map(([name, n]) => ({ name, files: n })).sort((a, b) => b.files - a.files)

  // ---------------------------------------------------------------- manifests
  const pkgFiles = files.filter((f) => base(f.path) === 'package.json' && f.path.split('/').length <= 3)
  const pkgs: { file: string; json: PackageJson }[] = []
  for (const f of pkgFiles) {
    try {
      pkgs.push({ file: f.path, json: JSON.parse(await fs.readText(f.path)) as PackageJson })
    } catch {
      finding({ severity: 'error', title: 'package.json cannot be parsed', detail: `${f.path} is not valid JSON, so dependencies and scripts cannot be read.`, section: 'dependencies', evidence: [{ file: f.path }] })
    }
  }
  const rootPkg = pkgs.find((p) => p.file === 'package.json')?.json ?? null
  const dependencies: ProjectAnalysis['dependencies'] = []
  for (const { file, json } of pkgs) {
    for (const [dev, deps] of [
      [false, json.dependencies],
      [true, json.devDependencies]
    ] as const) {
      for (const [name, version] of Object.entries(deps ?? {})) {
        if (file === 'package.json') dependencies.push({ name, version, dev })
        for (const rule of DEPENDENCY_RULES) {
          if (typeof rule.dep === 'string' ? rule.dep === name : rule.dep.test(name)) {
            addTech(rule.name, rule.category, { file, detail: `${name}@${version}` }, version.replace(/^[\^~>=<]+/, ''))
          }
        }
      }
    }
  }

  for (const f of files) {
    for (const rule of CONFIG_FILE_RULES) {
      const candidate = f.path.split('/').length <= 2 ? f.path.replace(/^[^/]+\/(?=prisma\/|supabase\/)/, '') : f.path
      if (rule.file.test(candidate) || rule.file.test(base(f.path))) {
        if (f.path.split('/').length <= 3) addTech(rule.name, rule.category, { file: f.path })
      }
    }
  }

  // Python manifests
  for (const name of ['requirements.txt', 'pyproject.toml']) {
    if (!paths.has(name)) continue
    const text = (await fs.readText(name).catch(() => '')).toLowerCase()
    for (const rule of PYTHON_RULES) {
      const dep = String(rule.dep)
      if (new RegExp(`(^|[\\s"'])${dep.replace(/[-]/g, '[-_]')}([\\s=<>~!\\[;"']|$)`, 'm').test(text)) addTech(rule.name, rule.category, { file: name })
    }
  }

  for (const lang of languages.slice(0, 6)) {
    if (['TypeScript', 'JavaScript', 'Python', 'Go', 'Rust', 'Java', 'Kotlin', 'Dart', 'Swift', 'C#', 'PHP', 'Ruby', 'HTML', 'CSS'].includes(lang.name)) {
      const sample = files.find((f) => LANGUAGE_BY_EXT[ext(f.path)] === lang.name)
      if (sample) addTech(lang.name, 'language', { file: sample.path, detail: `${lang.files} files` })
    }
  }

  const has = (name: string): boolean => techs.has(name)

  // ---------------------------------------------------------------- source scan (bounded)
  const sourceFiles = files.filter((f) => SOURCE_EXT.test(f.path) && f.size <= MAX_SCAN_BYTES).slice(0, 1500)
  const contents = new Map<string, string>()
  for (const f of sourceFiles) {
    try {
      contents.set(f.path, await fs.readText(f.path, { maxBytes: MAX_SCAN_BYTES }))
    } catch {
      /* binary or unreadable */
    }
  }

  // ---------------------------------------------------------------- routes
  const routes: RouteInfo[] = []
  const pushRoute = (r: RouteInfo): void => {
    if (!routes.some((x) => x.path === r.path && x.kind === r.kind)) routes.push(r)
  }
  const cleanSegs = (segs: string[]): string => '/' + segs.filter((s) => s && !/^\(.*\)$/.test(s) && !s.startsWith('@')).join('/')
  for (const f of files) {
    const p = f.path
    let m = /^(?:src\/)?app\/(.*?)\/?page\.(tsx|jsx|ts|js|mdx)$/.exec(p) ?? /^(?:src\/)?app\/()page\.(tsx|jsx|ts|js|mdx)$/.exec(p)
    if (m && (has('Next.js') || paths.has('next.config.js') || paths.has('next.config.mjs') || paths.has('next.config.ts'))) {
      pushRoute({ path: cleanSegs((m[1] ?? '').split('/')), file: p, kind: 'page' })
      continue
    }
    m = /^(?:src\/)?app\/(.*?)\/?route\.(ts|js)$/.exec(p)
    if (m && has('Next.js')) {
      pushRoute({ path: cleanSegs((m[1] ?? '').split('/')), file: p, kind: 'api' })
      continue
    }
    m = /^(?:src\/)?pages\/(.+)\.(tsx|jsx|ts|js|astro|md|mdx|vue)$/.exec(p)
    if (m && (has('Next.js') || has('Astro') || has('Nuxt'))) {
      const name = m[1] ?? ''
      if (/^_(app|document|error)$/.test(name)) continue
      const routePath = cleanSegs(name.replace(/(^|\/)index$/, '').split('/'))
      pushRoute({ path: routePath, file: p, kind: name.startsWith('api/') ? 'api' : 'page' })
      continue
    }
    m = /^src\/routes\/(.*?)\/?\+page\.svelte$/.exec(p)
    if (m) {
      pushRoute({ path: cleanSegs((m[1] ?? '').split('/')), file: p, kind: 'page' })
      continue
    }
    if (/\.html?$/.test(p) && !/(^|\/)(node_modules|dist|build|coverage)\//.test(p)) {
      const staticRoot = /^(public|static|docs|src)\//.test(p) ? p.slice(p.indexOf('/') + 1) : p
      pushRoute({ path: '/' + staticRoot.replace(/(^|\/)index\.html?$/, ''), file: p, kind: 'static' })
    }
  }
  // React Router style declarations
  for (const [file, text] of contents) {
    if (!/\.(t|j)sx?$/.test(file)) continue
    for (const m of text.matchAll(/<Route\s+[^>]*path=["'`]([^"'`]+)["'`]/g)) pushRoute({ path: m[1] ?? '/', file, kind: 'page' })
    if (/createBrowserRouter|createHashRouter/.test(text)) {
      for (const m of text.matchAll(/path:\s*["'`]([^"'`]+)["'`]/g)) pushRoute({ path: m[1] ?? '/', file, kind: 'page' })
    }
  }

  // ---------------------------------------------------------------- API endpoints
  const apiEndpoints: ApiEndpoint[] = []
  const lineOf = (text: string, index: number): number => text.slice(0, index).split('\n').length
  for (const [file, text] of contents) {
    if (/\.(m?[jt]sx?|cjs)$/.test(file)) {
      for (const m of text.matchAll(/\b(?:app|router|server|api|fastify)\.(get|post|put|patch|delete|all)\(\s*["'`](\/[^"'`]*)["'`]/g)) {
        apiEndpoints.push({ method: (m[1] ?? '').toUpperCase(), path: m[2] ?? '/', file, line: lineOf(text, m.index ?? 0) })
      }
    }
    if (file.endsWith('.py')) {
      for (const m of text.matchAll(/@(?:app|router|bp|blueprint)\.(get|post|put|patch|delete|route)\(\s*["']([^"']+)["']/g)) {
        apiEndpoints.push({ method: m[1] === 'route' ? 'ANY' : (m[1] ?? '').toUpperCase(), path: m[2] ?? '/', file, line: lineOf(text, m.index ?? 0) })
      }
    }
  }
  for (const r of routes.filter((r) => r.kind === 'api')) {
    const text = contents.get(r.file) ?? ''
    const methods = [...text.matchAll(/export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1] ?? '')
    for (const method of methods.length ? methods : ['ANY']) apiEndpoints.push({ method, path: r.path, file: r.file, line: 1 })
  }

  // ---------------------------------------------------------------- env, tests, assets, tokens
  const envNames = new Set<string>()
  for (const f of files.filter((f) => /(^|\/)\.env(\.[a-z]+)?$/i.test(f.path) && f.path.split('/').length <= 2)) {
    // Values are discarded inside envVarNames; only names leave this block.
    const text = await fs.readText(f.path, { allowSensitive: true, maxBytes: 64 * 1024 }).catch(() => '')
    for (const n of envVarNames(text)) envNames.add(n)
  }
  const referencedEnv = new Set<string>()
  for (const text of contents.values()) {
    for (const m of text.matchAll(/(?:process\.env|import\.meta\.env)\.([A-Z_][A-Z0-9_]*)/g)) referencedEnv.add(m[1] ?? '')
    for (const m of text.matchAll(/os\.environ(?:\.get)?\(?\[?["']([A-Z_][A-Z0-9_]*)["']/g)) referencedEnv.add(m[1] ?? '')
  }
  for (const n of referencedEnv) envNames.add(n)
  const missingEnvTemplate = referencedEnv.size > 0 && !files.some((f) => /(^|\/)\.env\.(example|sample|template)$/i.test(f.path))
  if (missingEnvTemplate) {
    finding({ severity: 'info', title: 'No .env.example file', detail: `The code reads ${referencedEnv.size} environment variable(s) but there is no .env.example documenting them.`, section: 'deployment', evidence: [] })
  }

  const testFiles = files
    .filter((f) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(f.path) || /(^|\/)tests?\/.*test_.*\.py$/.test(f.path) || /(^|\/)test_.*\.py$/.test(f.path))
    .map((f) => f.path)
  const scripts = rootPkg?.scripts ?? {}
  if (testFiles.length > 0 && rootPkg && !scripts.test) {
    finding({ severity: 'warning', title: 'Tests exist but there is no test script', detail: `${testFiles.length} test file(s) found, but package.json has no "test" script to run them.`, section: 'testing', evidence: [{ file: 'package.json' }] })
  }

  const assets = files
    .filter((f) => ASSET_EXT[ext(f.path)])
    .slice(0, 500)
    .map((f) => ({ file: f.path, kind: ASSET_EXT[ext(f.path)]! }))

  const designTokens: ProjectAnalysis['designTokens'] = []
  for (const f of files.filter((f) => /\.(css|scss)$/.test(f.path) && f.size <= MAX_SCAN_BYTES).slice(0, 50)) {
    const text = await fs.readText(f.path).catch(() => '')
    for (const m of text.matchAll(/(--[a-zA-Z0-9-_]+)\s*:\s*([^;}{]+);/g)) {
      if (designTokens.length >= 300) break
      designTokens.push({ name: m[1] ?? '', value: (m[2] ?? '').trim(), file: f.path })
    }
  }

  // ---------------------------------------------------------------- HTML checks (static sites)
  const htmlFiles = [...contents.keys()].filter((f) => /\.html?$/.test(f))
  for (const file of htmlFiles.slice(0, 100)) {
    const text = contents.get(file) ?? ''
    const isFragment = !/<html[\s>]/i.test(text)
    if (!isFragment && !/<title>[^<]+<\/title>/i.test(text)) {
      finding({ severity: 'warning', title: 'Page has no title', detail: `${file} has no <title>, so browser tabs and search results show no name.`, section: 'frontend', evidence: [{ file }] })
    }
    if (!isFragment && !/<meta[^>]+name=["']viewport["']/i.test(text)) {
      finding({ severity: 'warning', title: 'Page is not set up for mobile', detail: `${file} has no viewport meta tag, so phones render it zoomed out.`, section: 'frontend', evidence: [{ file }] })
    }
    const imgsNoAlt = [...text.matchAll(/<img\b(?![^>]*\balt=)[^>]*>/gi)].length
    if (imgsNoAlt > 0) {
      finding({ severity: 'warning', title: 'Images without alt text', detail: `${imgsNoAlt} image(s) in ${file} have no alt text for screen readers.`, section: 'frontend', evidence: [{ file }] })
    }
    for (const m of text.matchAll(/(?:href|src)=["']([^"'#?]+)["']/gi)) {
      const ref = m[1] ?? ''
      if (/^(https?:|mailto:|tel:|data:|\/\/|javascript:|\{)/i.test(ref) || ref.includes('${')) continue
      const resolved = ref.startsWith('/') ? ref.slice(1) : posix.normalize(posix.join(dirOf(file) === '.' ? '' : dirOf(file), ref))
      const candidates = [resolved, `${resolved}/index.html`, `public/${resolved}`, `static/${resolved}`]
      if (resolved && !candidates.some((c) => paths.has(c.replace(/\/$/, '')))) {
        finding({ severity: 'error', title: 'Broken local link', detail: `${file} references "${ref}", which does not exist in the project.`, section: 'frontend', evidence: [{ file, detail: ref }] })
      }
    }
  }

  // ---------------------------------------------------------------- dev command
  const devCommand = detectDevCommand(root, rootPkg, paths, techs)
  if (devCommand?.needsInstall) {
    finding({ severity: 'warning', title: 'Dependencies are not installed', detail: 'package.json lists dependencies but node_modules is missing. Install them before running the project.', section: 'dependencies', evidence: [{ file: 'package.json' }] })
  }

  // ---------------------------------------------------------------- database facts
  const dbEvidence: Evidence[] = []
  const prisma = files.find((f) => f.path.endsWith('schema.prisma'))
  if (prisma) {
    const text = await fs.readText(prisma.path).catch(() => '')
    const models = [...text.matchAll(/^model\s+(\w+)\s*\{/gm)].map((m) => m[1])
    dbEvidence.push({ file: prisma.path, detail: models.length ? `Models: ${models.join(', ')}` : 'No models yet' })
  }
  for (const f of files.filter((f) => f.path.endsWith('.sql')).slice(0, 30)) {
    const text = await fs.readText(f.path).catch(() => '')
    const tables = [...text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?["`]?([\w.]+)["`]?/gi)].map((m) => m[1])
    if (tables.length) dbEvidence.push({ file: f.path, detail: `Tables: ${tables.join(', ')}` })
  }

  // ---------------------------------------------------------------- classification
  const frontendTechs = ['React', 'Vue', 'Svelte', 'Angular', 'Solid', 'Preact', 'Astro', 'Next.js', 'Nuxt', 'SvelteKit', 'Remix']
  const backendTechs = ['Express', 'Fastify', 'Koa', 'Hono', 'NestJS', 'Django', 'Flask', 'FastAPI']
  const hasFrontend = frontendTechs.some(has) || htmlFiles.length > 0
  const hasBackend = backendTechs.some(has) || apiEndpoints.length > 0
  const dbTechs = [...techs.values()].filter((t) => t.category === 'database')
  const authTechs = [...techs.values()].filter((t) => t.category === 'auth')
  const deployTechs = [...techs.values()].filter((t) => t.category === 'deployment')
  const testTechs = [...techs.values()].filter((t) => t.category === 'testing')

  let detectedType: ProjectType = 'unknown'
  if (files.some((f) => f.path.endsWith('AndroidManifest.xml'))) detectedType = 'android'
  else if (files.some((f) => /\.xcodeproj\//.test(f.path) || f.path.endsWith('.xcodeproj'))) detectedType = 'ios'
  else if (has('Flutter / Dart') || has('React Native') || has('Expo')) detectedType = 'cross-platform'
  else if (has('Electron') || has('Tauri')) detectedType = 'desktop'
  else if (hasFrontend && (hasBackend || dbTechs.length > 0) && !(htmlFiles.length > 0 && !frontendTechs.some(has) && !hasBackend)) detectedType = 'full-stack'
  else if (frontendTechs.some(has)) detectedType = 'web-app'
  else if (htmlFiles.length > 0) detectedType = 'website'
  else if (hasBackend) detectedType = apiEndpoints.length > 0 ? 'api' : 'backend'
  else if (has('LangChain') || has('LangGraph')) detectedType = 'ai-agent'

  const isWeb = ['website', 'web-app', 'full-stack'].includes(detectedType) || devCommand !== null

  // ---------------------------------------------------------------- sections
  const sections: ProjectSection[] = []
  const statusFor = (section: SectionId, fallback: StatusTone = 'working'): StatusTone => {
    const fs_ = findings.filter((f) => f.section === section)
    if (fs_.some((f) => f.severity === 'error')) return 'error'
    if (fs_.some((f) => f.severity === 'warning')) return 'attention'
    return fallback
  }
  const countIssues = (section: SectionId): string => {
    const n = findings.filter((f) => f.section === section && f.severity !== 'info').length
    return n ? ` · ${n} issue${n > 1 ? 's' : ''}` : ''
  }
  sections.push({ id: 'overview', label: 'Overview', status: findings.some((f) => f.severity === 'error') ? 'error' : findings.some((f) => f.severity === 'warning') ? 'attention' : 'working', summary: `${files.length} files analysed`, implemented: true, evidence: [] })
  if (isWeb) {
    sections.push({
      id: 'preview',
      label: 'Live Preview',
      status: devCommand ? (devCommand.needsInstall ? 'attention' : 'not_configured') : 'not_configured',
      summary: devCommand ? (devCommand.kind === 'static' ? `Static site from ${devCommand.root === '.' ? 'project root' : devCommand.root}` : `npm run ${devCommand.script}`) : 'No runnable entry found',
      implemented: true,
      evidence: devCommand ? [{ file: devCommand.kind === 'static' ? posix.join(devCommand.root, 'index.html') : 'package.json' }] : []
    })
  }
  if (hasFrontend) {
    const fw = frontendTechs.filter(has)
    sections.push({ id: 'frontend', label: 'Frontend', status: statusFor('frontend'), summary: `${fw.length ? fw.join(', ') : 'HTML/CSS'} · ${routes.filter((r) => r.kind !== 'api').length} pages${countIssues('frontend')}`, implemented: true, evidence: routes.slice(0, 10).map((r) => ({ file: r.file })) })
  }
  if (hasBackend) {
    sections.push({ id: 'backend', label: 'Backend', status: statusFor('backend'), summary: backendTechs.filter(has).join(', ') || 'Server code detected', implemented: true, evidence: apiEndpoints.slice(0, 10).map((e) => ({ file: e.file, detail: `${e.method} ${e.path}` })) })
  }
  if (dbTechs.length > 0 || dbEvidence.length > 0) {
    sections.push({ id: 'database', label: 'Database', status: statusFor('database'), summary: dbTechs.map((t) => t.name).join(', ') || 'SQL files', implemented: true, evidence: [...dbEvidence, ...dbTechs.flatMap((t) => t.evidence)].slice(0, 10) })
  }
  if (apiEndpoints.length > 0) {
    sections.push({ id: 'api', label: 'API', status: statusFor('api'), summary: `${apiEndpoints.length} endpoint${apiEndpoints.length > 1 ? 's' : ''}`, implemented: true, evidence: apiEndpoints.slice(0, 10).map((e) => ({ file: e.file, detail: `${e.method} ${e.path}` })) })
  }
  if (has('Tailwind CSS') || designTokens.length > 0 || files.some((f) => /\.(css|scss)$/.test(f.path))) {
    sections.push({ id: 'design-system', label: 'Design System', status: statusFor('design-system'), summary: `${designTokens.length} CSS custom properties${has('Tailwind CSS') ? ' · Tailwind' : ''}`, implemented: true, evidence: [...new Set(designTokens.map((t) => t.file))].slice(0, 10).map((file) => ({ file })) })
  }
  if (assets.length > 0) {
    sections.push({ id: 'assets', label: 'Assets & Branding', status: 'working', summary: `${assets.length} asset files`, implemented: true, evidence: assets.slice(0, 10).map((a) => ({ file: a.file })) })
  }
  if (authTechs.length > 0) {
    sections.push({ id: 'auth', label: 'Authentication', status: statusFor('auth'), summary: authTechs.map((t) => t.name).join(', '), implemented: true, evidence: authTechs.flatMap((t) => t.evidence).slice(0, 10) })
  }
  const hasCode = sourceFiles.some((f) => !/\.html?$/.test(f.path))
  if (testFiles.length > 0 || testTechs.length > 0 || hasCode) {
    sections.push({ id: 'testing', label: 'Testing', status: testFiles.length === 0 ? 'not_configured' : statusFor('testing'), summary: testFiles.length ? `${testFiles.length} test files${testTechs.length ? ' · ' + testTechs.map((t) => t.name).join(', ') : ''}` : 'No tests found', implemented: true, evidence: testFiles.slice(0, 10).map((file) => ({ file })) })
  }
  if (deployTechs.length > 0 || isWeb || hasBackend) {
    sections.push({ id: 'deployment', label: 'Deployment', status: deployTechs.length ? statusFor('deployment') : 'not_configured', summary: deployTechs.length ? deployTechs.map((t) => t.name).join(', ') : 'No hosting configuration found', implemented: true, evidence: deployTechs.flatMap((t) => t.evidence).slice(0, 10) })
  }
  if (dependencies.length > 0) {
    sections.push({ id: 'dependencies', label: 'Dependencies', status: statusFor('dependencies'), summary: `${dependencies.filter((d) => !d.dev).length} runtime · ${dependencies.filter((d) => d.dev).length} dev`, implemented: true, evidence: [{ file: 'package.json' }] })
  }
  sections.push({ id: 'memory', label: 'AI Memory', status: 'not_configured', summary: 'Planned for Phase 3 (local embeddings and project memory)', implemented: false, evidence: [] })

  // ---------------------------------------------------------------- components (seed of the Phase 2 Project Graph)
  const components: ProjectComponent[] = []
  if (hasFrontend) {
    components.push({
      id: 'frontend',
      type: devCommand?.kind === 'static' && !frontendTechs.some(has) ? 'static-site' : 'frontend',
      name: devCommand?.kind === 'static' && !frontendTechs.some(has) ? 'Static website' : 'Web frontend',
      description: `${routes.filter((r) => r.kind !== 'api').length} pages`,
      technologies: [...techs.values()].filter((t) => ['framework', 'styling'].includes(t.category) && !backendTechs.includes(t.name)).map((t) => t.name),
      files: routes.filter((r) => r.kind !== 'api').map((r) => r.file).slice(0, 50),
      dependsOn: hasBackend ? ['backend'] : apiEndpoints.length ? ['api'] : [],
      status: statusFor('frontend')
    })
  }
  if (hasBackend) {
    components.push({ id: 'backend', type: 'backend', name: 'Backend', description: `${apiEndpoints.length} endpoints`, technologies: backendTechs.filter(has), files: [...new Set(apiEndpoints.map((e) => e.file))].slice(0, 50), dependsOn: dbTechs.length ? ['database'] : [], status: statusFor('backend') })
  }
  if (dbTechs.length || dbEvidence.length) {
    components.push({ id: 'database', type: 'database', name: 'Database', description: dbTechs.map((t) => t.name).join(', '), technologies: dbTechs.map((t) => t.name), files: dbEvidence.map((e) => e.file), dependsOn: [], status: statusFor('database') })
  }

  return {
    projectId,
    analyzedAt: Date.now(),
    durationMs: Date.now() - started,
    fileCount: files.length,
    truncated,
    detectedType,
    languages,
    technologies: [...techs.values()].sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name)),
    sections,
    components,
    routes: routes.sort((a, b) => a.path.localeCompare(b.path)).slice(0, 500),
    apiEndpoints: apiEndpoints.slice(0, 500),
    scripts,
    dependencies,
    envVarNames: [...envNames].sort(),
    devCommand,
    testFiles: testFiles.slice(0, 500),
    assets,
    designTokens,
    findings
  }
}

function detectDevCommand(root: string, pkg: PackageJson | null, paths: Set<string>, techs: Map<string, Technology>): DevCommand | null {
  if (pkg) {
    const scripts = pkg.scripts ?? {}
    const script = scripts.dev ? 'dev' : scripts.start ? 'start' : scripts.serve ? 'serve' : null
    if (script) {
      const pm = paths.has('pnpm-lock.yaml') ? 'pnpm' : paths.has('yarn.lock') ? 'yarn' : paths.has('bun.lockb') || paths.has('bun.lock') ? 'bun' : 'npm'
      const framework = ['Next.js', 'Astro', 'Nuxt', 'SvelteKit', 'Remix', 'Angular', 'Vite', 'Express'].find((f) => techs.has(f))
      const depCount = Object.keys(pkg.dependencies ?? {}).length + Object.keys(pkg.devDependencies ?? {}).length
      return {
        kind: 'npm-script',
        script,
        packageManager: pm,
        framework,
        expectedPort: framework ? FRAMEWORK_PORTS[framework] : undefined,
        needsInstall: depCount > 0 && !existsSync(join(root, 'node_modules')),
        root: '.'
      }
    }
  }
  for (const dir of ['.', 'public', 'src', 'docs', 'site', 'www']) {
    const index = dir === '.' ? 'index.html' : `${dir}/index.html`
    if (paths.has(index)) return { kind: 'static', needsInstall: false, root: dir }
  }
  return null
}

export type { ListedFile }
