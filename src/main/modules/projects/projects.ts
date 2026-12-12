import { promises as fsp, watch, type FSWatcher, existsSync, statSync } from 'node:fs'
import { join, resolve, basename } from 'node:path'
import { z } from 'zod'
import type { Project, ProjectAnalysis, ProjectType, RuntimeProcess } from '@shared/types'
import { recommendationSchema, type ProjectRecommendation } from '@shared/ipc'
import type { EventBus } from '../../lib/events'
import { newId } from '../../lib/ids'
import { UserError } from '../../lib/errors'
import type { Repositories } from '../storage/repositories'
import type { GitManager } from '../git/git'
import type { RuntimeManager } from '../runtime/runtime'
import type { AiManager } from '../ai/manager'
import { IGNORED_DIRS, safeProjectName } from '../fs/safe-fs'
import { analyzeProject } from '../intelligence/analyzer'

/**
 * Project Manager: create/import/clone, metadata, analysis cache and file watching.
 * File changes trigger a debounced re-analysis and, for static sites, a preview reload.
 */
export class ProjectService {
  private watchers = new Map<string, FSWatcher>()
  private timers = new Map<string, NodeJS.Timeout>()
  private analyzing = new Map<string, Promise<ProjectAnalysis>>()
  onStaticChange: ((projectId: string) => void) | null = null

  constructor(
    private readonly repos: Repositories,
    private readonly bus: EventBus,
    private readonly git: GitManager,
    private readonly runtime: RuntimeManager,
    private readonly ai: AiManager
  ) {}

  list(): Project[] {
    return this.repos.projects.list().filter((p) => existsSync(p.path) || true)
  }

  get(id: string): Project {
    const p = this.repos.projects.get(id)
    if (!p) throw new UserError('Project not found')
    return p
  }

  private async register(path: string, partial: Partial<Project>): Promise<Project> {
    const real = await fsp.realpath(path)
    const existing = this.repos.projects.byPath(real)
    if (existing) return existing
    const now = Date.now()
    const project: Project = {
      id: newId(),
      name: partial.name ?? basename(real),
      path: real,
      type: partial.type ?? 'unknown',
      description: partial.description ?? '',
      category: partial.category ?? '',
      favorite: false,
      archived: false,
      stack: partial.stack ?? [],
      createdAt: now,
      updatedAt: now,
      lastOpenedAt: null
    }
    this.repos.projects.insert(project)
    this.bus.emit({ type: 'projects:updated' })
    return project
  }

  async create(input: { name: string; parentDir: string; type: ProjectType; description: string; stack: string[] }): Promise<Project> {
    const dirName = safeProjectName(input.name)
    const parent = resolve(input.parentDir)
    if (!existsSync(parent) || !statSync(parent).isDirectory()) throw new UserError('The parent folder does not exist')
    const target = join(parent, dirName)
    if (existsSync(target)) {
      const entries = await fsp.readdir(target)
      if (entries.length > 0) throw new UserError(`${target} already exists and is not empty. Import it instead.`)
    }
    await fsp.mkdir(target, { recursive: true })
    await fsp.writeFile(
      join(target, 'README.md'),
      `# ${input.name}\n\n${input.description || 'Created with KAIIDE.'}\n${input.stack.length ? `\nPlanned stack: ${input.stack.join(', ')}\n` : ''}`,
      'utf8'
    )
    const project = await this.register(target, { name: input.name, type: input.type, description: input.description, stack: input.stack })
    if (await this.git.gitAvailable()) {
      try {
        await this.git.init(target)
        const cp = await this.git.createCheckpoint(project.id, target, 'Project created', 'project-created')
        this.repos.checkpoints.insert(cp)
      } catch (err) {
        console.warn('[projects] git init failed', err)
      }
    }
    return project
  }

  async import(path: string): Promise<Project> {
    const abs = resolve(path)
    if (!existsSync(abs) || !statSync(abs).isDirectory()) throw new UserError('That folder does not exist')
    const project = await this.register(abs, {})
    // Fill in type/stack from deterministic analysis. Nothing in the folder is changed.
    const analysis = await this.refreshAnalysis(project.id)
    const updated: Project = {
      ...project,
      type: project.type === 'unknown' ? analysis.detectedType : project.type,
      stack: project.stack.length ? project.stack : analysis.technologies.filter((t) => ['framework', 'database', 'styling'].includes(t.category)).map((t) => t.name).slice(0, 6),
      updatedAt: Date.now()
    }
    this.repos.projects.save(updated)
    return updated
  }

  async clone(url: string, parentDir: string): Promise<Project> {
    const name = safeProjectName(basename(url.replace(/\.git$/, '').replace(/[:/]+$/, '')) || 'repository')
    const target = join(resolve(parentDir), name)
    if (existsSync(target)) throw new UserError(`${target} already exists`)
    await this.git.clone(url, target)
    return this.import(target)
  }

  update(id: string, patch: Partial<Pick<Project, 'name' | 'favorite' | 'archived' | 'category' | 'description' | 'type'>>): Project {
    const p = { ...this.get(id), ...patch, updatedAt: Date.now() }
    this.repos.projects.save(p)
    this.bus.emit({ type: 'projects:updated' })
    return p
  }

  /** Removes the project from KAIIDE. Files on disk are never deleted. */
  async remove(id: string): Promise<void> {
    await this.runtime.stopProject(id)
    this.unwatch(id)
    this.repos.projects.remove(id)
    this.bus.emit({ type: 'projects:updated' })
  }

  async open(id: string): Promise<Project> {
    const p = this.get(id)
    if (!existsSync(p.path)) throw new UserError(`The folder ${p.path} no longer exists`)
    const updated = { ...p, lastOpenedAt: Date.now() }
    this.repos.projects.save(updated)
    this.watch(updated)
    if (!this.repos.analyses.get(id)) void this.refreshAnalysis(id).catch(() => undefined)
    this.bus.emit({ type: 'projects:updated' })
    return updated
  }

  async analysis(projectId: string): Promise<ProjectAnalysis> {
    return this.repos.analyses.get(projectId) ?? this.refreshAnalysis(projectId)
  }

  cachedAnalysis(projectId: string): ProjectAnalysis | null {
    return this.repos.analyses.get(projectId)
  }

  async refreshAnalysis(projectId: string): Promise<ProjectAnalysis> {
    const running = this.analyzing.get(projectId)
    if (running) return running
    const p = this.get(projectId)
    const job = analyzeProject(projectId, p.path)
      .then((a) => {
        this.repos.analyses.save(a)
        this.bus.emit({ type: 'analysis:updated', analysis: a })
        return a
      })
      .finally(() => this.analyzing.delete(projectId))
    this.analyzing.set(projectId, job)
    return job
  }

  async startServer(projectId: string): Promise<RuntimeProcess> {
    const p = this.get(projectId)
    const a = await this.refreshAnalysis(projectId)
    return this.runtime.startServer(projectId, p.path, a.devCommand)
  }

  async install(projectId: string): Promise<RuntimeProcess> {
    const p = this.get(projectId)
    const a = await this.analysis(projectId)
    const proc = await this.runtime.install(projectId, p.path, a.devCommand)
    void this.refreshAnalysis(projectId)
    return proc
  }

  async afterAgentChanges(projectId: string): Promise<void> {
    await this.refreshAnalysis(projectId)
    this.onStaticChange?.(projectId)
  }

  private watch(p: Project): void {
    if (this.watchers.has(p.id)) return
    try {
      const w = watch(p.path, { recursive: true }, (_event, file) => {
        const f = String(file ?? '')
        const first = f.split(/[\\/]/)[0] ?? ''
        if (IGNORED_DIRS.has(first) || f.includes(`${'node_modules'}`)) return
        const existing = this.timers.get(p.id)
        if (existing) clearTimeout(existing)
        this.timers.set(
          p.id,
          setTimeout(() => {
            this.timers.delete(p.id)
            void this.refreshAnalysis(p.id).catch(() => undefined)
            if (this.runtime.staticSiteRoot(p.id)) this.onStaticChange?.(p.id)
          }, 600)
        )
      })
      w.on('error', () => this.unwatch(p.id))
      this.watchers.set(p.id, w)
    } catch (err) {
      console.warn('[projects] file watching unavailable', err)
    }
  }

  private unwatch(id: string): void {
    this.watchers.get(id)?.close()
    this.watchers.delete(id)
  }

  closeAll(): void {
    for (const id of [...this.watchers.keys()]) this.unwatch(id)
  }

  /** AI recommendation for a new project idea. Structured output, validated before use. */
  async recommend(description: string, modelName: string | null, defaultModel: string | null): Promise<ProjectRecommendation> {
    const chosen = modelName ?? defaultModel
    if (!chosen) throw new UserError('Choose an AI model first (Settings > AI models).')
    const { provider, model } = this.ai.resolveModel(chosen)
    const schema = z.toJSONSchema(recommendationSchema) as Record<string, unknown>
    delete schema.$schema
    const result = await provider.chat({
      model,
      format: schema,
      temperature: 0.2,
      messages: [
        {
          role: 'system',
          content:
            'You recommend a technology stack for a new software project. Prefer the simplest stack that meets the need: a plain HTML/CSS/JS website needs no framework. Reply with JSON only. type must be one of: website, web-app, android, ios, cross-platform, desktop, backend, api, ai-agent, automation, full-stack. name is a short lowercase project name using letters, numbers and dashes. steps are 3 to 8 short implementation steps in plain language.'
        },
        { role: 'user', content: description }
      ]
    })
    const text = result.content.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      throw new UserError('The model did not return a valid recommendation. Try again or pick another model.')
    }
    const parsed = recommendationSchema.safeParse(json)
    if (!parsed.success) throw new UserError('The model returned an incomplete recommendation. Try again or pick another model.')
    return parsed.data
  }
}
