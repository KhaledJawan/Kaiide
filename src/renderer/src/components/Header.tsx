import { ChevronDown, Cpu, Folder, GitBranch, History, Play, RotateCw, Settings2, Square, Download, ExternalLink, FolderOpen } from 'lucide-react'
import type { ReactNode } from 'react'
import { useApp } from '../store/app'
import { invoke } from '../lib/api'
import { useT } from '../lib/i18n'
import { modelLabel, modelProvider } from '../lib/format'
import { Logo, Menu } from './ui'

export function AiChip() {
  const status = useApp((s) => s.aiStatus)
  const current = useApp((s) => s.currentModel())
  const settings = useApp((s) => s.settings)
  const openSettings = useApp((s) => s.openSettings)
  const providerId = modelProvider(current)
  if (providerId !== 'ollama') {
    const p = settings?.providers.find((x) => x.id === providerId)
    const ok = Boolean(p?.enabled && p.hasApiKey)
    return (
      <button className="chip" style={{ cursor: 'pointer' }} title={ok ? `${p?.name ?? providerId} · cloud` : 'Add the API key in Settings'} onClick={() => openSettings('models')} data-testid="ai-chip">
        <span className={`dot ${ok ? 'working' : 'error'}`} />
        {(p?.name ?? providerId).replace(/.*\((.*)\).*/, '$1')} · cloud{ok ? '' : ' · no key'}
      </button>
    )
  }
  const tone = !status ? 'not_configured' : status.reachable ? 'working' : 'error'
  const label = !status ? 'Checking local AI…' : status.reachable ? 'Local AI · ready' : 'Local AI · not running'
  const title = !status ? '' : status.reachable ? `Ollama ${status.version ?? ''} is running on this computer` : `Ollama is not running. ${status.error ?? ''} Click to set up AI.`
  return (
    <button className="chip" style={{ cursor: 'pointer' }} title={title} onClick={() => openSettings('models')} data-testid="ai-chip">
      <span className={`dot ${tone}`} />
      {label}
    </button>
  )
}

export function ModelPicker({ compact = false }: { compact?: boolean }) {
  const models = useApp((s) => s.allModels)
  const errors = useApp((s) => s.modelErrors)
  const settings = useApp((s) => s.settings)
  const current = useApp((s) => s.currentModel())
  const setModel = useApp((s) => s.setModel)
  const openSettings = useApp((s) => s.openSettings)
  const refresh = useApp((s) => s.refreshModels)
  const local = models.filter((m) => m.providerId === 'ollama')
  const cloudProviders = (settings?.providers ?? []).filter((p) => p.id !== 'ollama' && p.enabled)
  const anyCloudKey = (settings?.providers ?? []).some((p) => p.kind !== 'ollama' && p.kind !== 'openai-compatible' && p.hasApiKey)
  const row = (m: (typeof models)[number], close: () => void) => (
    <button
      key={m.id}
      onClick={() => {
        void setModel(m.ref)
        close()
      }}
    >
      <span className="mono" style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.name}</span>
      {m.capabilities.tools && <span className="chip">tools</span>}
      {m.ref === current && <span className="t-accent">●</span>}
    </button>
  )
  return (
    <Menu
      align="end"
      width={320}
      trigger={(toggle) => (
        <button
          className={`btn gh ${compact ? 'sm' : ''}`}
          onClick={() => {
            void refresh()
            toggle()
          }}
          data-testid="model-picker"
        >
          <Cpu className="i" />
          <span style={{ color: current ? 'var(--tx)' : 'var(--fa)' }} className="mono">
            {current ? modelLabel(current) : 'Choose a model'}
          </span>
          <ChevronDown className="i" />
        </button>
      )}
    >
      {(close) => (
        <>
          <div className="lbl" style={{ padding: '6px 8px 2px' }}>On this computer</div>
          {local.length === 0 && <div className="fa" style={{ padding: 8, fontSize: 12 }}>No local models found. Is Ollama running?</div>}
          {local.map((m) => row(m, close))}
          {cloudProviders.map((p) => {
            const list = models.filter((m) => m.providerId === p.id)
            const err = errors.find((e) => e.providerId === p.id)
            return (
              <div key={p.id}>
                <div className="lbl" style={{ padding: '8px 8px 2px' }}>{p.name} · cloud</div>
                {err && <div className="t-error" style={{ padding: '2px 8px 6px', fontSize: 12 }}>{err.error}</div>}
                {!err && list.length === 0 && <div className="fa" style={{ padding: 8, fontSize: 12 }}>No models available.</div>}
                {list.map((m) => row(m, close))}
              </div>
            )
          })}
          <div style={{ borderTop: '1px solid var(--bd)', margin: '4px 0' }} />
          <button
            onClick={() => {
              openSettings('models')
              close()
            }}
          >
            <Download className="i" /> {anyCloudKey ? 'Manage models' : 'Manage models · add ChatGPT, Claude or Gemini'}
          </button>
        </>
      )}
    </Menu>
  )
}

export function HeaderBar({ children }: { children?: ReactNode }) {
  const setScreen = useApp((s) => s.setScreen)
  const projectId = useApp((s) => s.projectId)
  const closeProject = useApp((s) => s.closeProject)
  return (
    <header style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 44, padding: '4px 10px', background: 'var(--s1)', borderBottom: '1px solid var(--bd)', flex: 'none' }}>
      <button
        className="row"
        style={{ gap: 8, paddingInlineEnd: 6, background: 'none', border: 0, color: 'inherit', cursor: 'pointer', font: 'inherit' }}
        onClick={() => (projectId ? closeProject() : setScreen('projects'))}
        aria-label="All projects"
      >
        <Logo />
        <span style={{ fontWeight: 600, letterSpacing: '0.08em', fontSize: 13 }}>KAIIDE</span>
      </button>
      <div className="sep" />
      {children}
    </header>
  )
}

export function WorkspaceHeader() {
  const t = useT()
  const project = useApp((s) => s.projects.find((p) => p.id === s.projectId))
  const projects = useApp((s) => s.projects)
  const openProject = useApp((s) => s.openProject)
  const closeProject = useApp((s) => s.closeProject)
  const processes = useApp((s) => s.processes)
  const git = useApp((s) => s.git)
  const checkpoints = useApp((s) => s.checkpoints)
  const setSection = useApp((s) => s.setSection)
  const openSettings = useApp((s) => s.openSettings)
  const run = useApp((s) => s.run)
  const analysis = useApp((s) => s.analysis)
  const server = [...processes].reverse().find((p) => p.kind !== 'command')
  const live = server && ['running', 'starting', 'installing'].includes(server.status) ? server : null
  if (!project) return null
  const start = async (): Promise<void> => {
    if (analysis?.devCommand?.needsInstall) {
      setSection('preview')
      return
    }
    await run(invoke('runtime:start', { projectId: project.id }))
    setSection('preview')
  }
  return (
    <HeaderBar>
      <Menu
        trigger={(toggle) => (
          <button className="btn gh" onClick={toggle} data-testid="project-switcher">
            <Folder className="i" />
            <span style={{ color: 'var(--tx)' }}>{project.name}</span>
            <ChevronDown className="i" />
          </button>
        )}
      >
        {(close) => (
          <>
            {projects
              .filter((p) => !p.archived)
              .slice(0, 12)
              .map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    close()
                    if (p.id !== project.id) void openProject(p.id)
                  }}
                >
                  <Folder className="i" />
                  <span style={{ flex: 1 }}>{p.name}</span>
                  {p.id === project.id && <span className="t-accent">●</span>}
                </button>
              ))}
            <div style={{ borderTop: '1px solid var(--bd)', margin: '4px 0' }} />
            <button
              onClick={() => {
                close()
                void invoke('app:openProjectWindow', { projectId: project.id })
              }}
            >
              <ExternalLink className="i" /> Open in a new window
            </button>
            <button
              onClick={() => {
                close()
                void invoke('app:showInFolder', { projectId: project.id })
              }}
            >
              <FolderOpen className="i" /> Show in folder
            </button>
            <button
              onClick={() => {
                close()
                closeProject()
              }}
            >
              <Folder className="i" /> {t('All projects')}
            </button>
          </>
        )}
      </Menu>
      <span className="chip" data-testid="runtime-chip" title={live?.status === 'running' ? 'Your app is running. See it in Live Preview.' : live ? 'Starting your app…' : 'Your app is not running. Press Run app to start it.'}>
        <span className={`dot ${live?.status === 'running' ? 'working' : live ? 'in_progress' : 'not_configured'}`} />
        {live?.status === 'running' ? `${t('Running')} · ${live.url?.replace(/^https?:\/\//, '').replace(/\/$/, '')}` : live ? 'Starting…' : t('Not running')}
      </span>
      {!live && analysis?.devCommand && (
        <button className="btn sm" onClick={() => void start()} title="Start your app so you can see it in Live Preview" data-testid="run-app">
          <Play className="i" /> Run app
        </button>
      )}
      <div className="sep" />
      {git?.isRepo ? (
        <span className="btn gh" style={{ cursor: 'default' }} title={`Git branch "${git.branch ?? 'detached'}". ${git.changedFiles.length} file(s) changed since your last Git commit. KAIIDE's saved versions are separate and never touch your commits.`}>
          <GitBranch className="i" />
          <span style={{ color: 'var(--tx)' }}>{git.branch ?? 'detached'}</span>
          {git.changedFiles.length > 0 && <span className="fa">· {git.changedFiles.length} changed {git.changedFiles.length === 1 ? 'file' : 'files'}</span>}
        </span>
      ) : (
        <span className="fa" style={{ fontSize: 12, paddingInline: 6 }}>No version history</span>
      )}
      <button className="btn gh" onClick={() => setSection('overview')} title="Saved versions of your project. KAIIDE saves one before every AI change, so you can always go back. Open Overview to restore one.">
        <History className="i" />
        {checkpoints.length} saved {checkpoints.length === 1 ? 'version' : 'versions'}
      </button>
      <div style={{ flex: 1 }} />
      <ModelPicker />
      <AiChip />
      <div className="sep" />
      <button className="btn gh ib" aria-label={t('Stop')} title="Stop your app" disabled={!live} onClick={() => live && void run(invoke('runtime:stop', { processId: live.id }))}>
        <Square className="i" />
      </button>
      <button className="btn gh ib" aria-label={t('Restart')} title="Restart your app" disabled={!live} onClick={() => void run(invoke('runtime:restart', { projectId: project.id }))}>
        <RotateCw className="i" />
      </button>
      <button className="btn gh ib" aria-label={t('Settings')} title={t('Settings')} onClick={() => openSettings()}>
        <Settings2 className="i" />
      </button>
    </HeaderBar>
  )
}
