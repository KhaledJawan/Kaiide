import { join } from 'node:path'
import { EventBus } from './lib/events'
import { Database } from './modules/storage/db'
import { createRepositories, type Repositories } from './modules/storage/repositories'
import { SettingsService, type SecretCipher } from './modules/settings/settings'
import { PermissionManager } from './modules/permissions/permissions'
import { AiManager } from './modules/ai/manager'
import { GitManager } from './modules/git/git'
import { RuntimeManager } from './modules/runtime/runtime'
import { ProjectService } from './modules/projects/projects'
import { AgentEngine } from './modules/agent/engine'
import type { PreviewProbe } from './modules/agent/tools/types'

/** Composition root shared by the Electron app and the integration tests (no Electron imports). */
export interface Services {
  bus: EventBus
  db: Database
  repos: Repositories
  settings: SettingsService
  permissions: PermissionManager
  ai: AiManager
  git: GitManager
  runtime: RuntimeManager
  projects: ProjectService
  agent: AgentEngine
  setPreview(probe: PreviewProbe): void
  dispose(): Promise<void>
}

export function createServices(opts: { dataDir: string; cipher: SecretCipher; ollamaUrl?: string }): Services {
  const bus = new EventBus()
  const db = new Database(join(opts.dataDir, 'kaiide.db'))
  const repos = createRepositories(db)
  repos.conversations.recoverInterrupted()
  const settings = new SettingsService(repos.kv, bus, opts.cipher, opts.ollamaUrl)
  const permissions = new PermissionManager(bus, () => settings.get().permissions)
  const ai = new AiManager(settings, bus)
  const git = new GitManager()
  const runtime = new RuntimeManager(bus)
  const projects = new ProjectService(repos, bus, git, runtime, ai)
  let preview: PreviewProbe | null = null
  const previewProxy: PreviewProbe = {
    inspect: (id) => (preview ? preview.inspect(id) : Promise.resolve(null)),
    open: (id, url) => (preview ? preview.open(id, url) : Promise.resolve())
  }
  const agent = new AgentEngine({
    repos,
    bus,
    permissions,
    ai,
    settings,
    runtime,
    git,
    projects: {
      get: (id) => projects.get(id),
      analysis: (id) => projects.analysis(id),
      refreshAnalysis: (id) => projects.refreshAnalysis(id),
      startServer: (id) => projects.startServer(id),
      afterAgentChanges: (id) => projects.afterAgentChanges(id)
    },
    preview: previewProxy
  })
  return {
    bus,
    db,
    repos,
    settings,
    permissions,
    ai,
    git,
    runtime,
    projects,
    agent,
    setPreview: (p) => {
      preview = p
    },
    async dispose() {
      agent.cancelAll()
      projects.closeAll()
      await runtime.stopAll()
      db.close()
    }
  }
}
