import { useEffect, useMemo, useState } from 'react'
import { Archive, ArchiveRestore, Clock, Folder, FolderInput, GitBranch, Globe, Monitor, Plus, Search, Server, Smartphone, Sparkles, Star, Trash2, Bot, Cog, Layers } from 'lucide-react'
import type { Project, ProjectType, ToolchainInfo } from '@shared/types'
import { PROJECT_TYPES } from '@shared/types'
import type { ProjectRecommendation } from '@shared/ipc'
import { useApp } from '../store/app'
import { invoke } from '../lib/api'
import { ago, shortPath } from '../lib/format'
import { useT } from '../lib/i18n'
import { HeaderBar, AiChip, ModelPicker } from '../components/Header'
import { Empty, Modal, Spinner } from '../components/ui'
import { AiSetupCard } from '../components/AiSetup'

const TYPE_LABEL: Record<ProjectType, string> = {
  website: 'Website',
  'web-app': 'Web app',
  android: 'Android app',
  ios: 'iOS app',
  'cross-platform': 'Cross-platform app',
  desktop: 'Desktop app',
  backend: 'Backend service',
  api: 'API',
  'ai-agent': 'AI agent',
  automation: 'Automation tool',
  'full-stack': 'Full-stack app',
  unknown: 'Not detected yet'
}

export function typeIcon(type: ProjectType) {
  if (type === 'website' || type === 'web-app' || type === 'full-stack') return Globe
  if (type === 'android' || type === 'ios' || type === 'cross-platform') return Smartphone
  if (type === 'desktop') return Monitor
  if (type === 'backend' || type === 'api') return Server
  if (type === 'ai-agent') return Bot
  if (type === 'automation') return Cog
  return Layers
}

const FILTERS: { id: string; label: string; types: ProjectType[] | null }[] = [
  { id: 'all', label: 'All', types: null },
  { id: 'web', label: 'Web', types: ['website', 'web-app', 'full-stack'] },
  { id: 'mobile', label: 'Mobile', types: ['android', 'ios', 'cross-platform'] },
  { id: 'desktop', label: 'Desktop', types: ['desktop'] },
  { id: 'backend', label: 'Backend', types: ['backend', 'api', 'ai-agent', 'automation'] }
]

type View = 'recent' | 'all' | 'favorites' | 'archived'
type Dialog = { kind: 'ai'; idea: string } | { kind: 'empty' } | { kind: 'clone' } | null

export function ProjectsScreen() {
  const t = useT()
  const projects = useApp((s) => s.projects)
  const openProject = useApp((s) => s.openProject)
  const run = useApp((s) => s.run)
  const [view, setView] = useState<View>('recent')
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [idea, setIdea] = useState('')
  const [dialog, setDialog] = useState<Dialog>(null)
  const [tools, setTools] = useState<ToolchainInfo[] | null>(null)

  useEffect(() => {
    void invoke('runtime:toolchains').then(setTools).catch(() => setTools([]))
  }, [])

  const visible = useMemo(() => {
    const f = FILTERS.find((x) => x.id === filter)
    const q = query.trim().toLowerCase()
    let list = projects.filter((p) => (view === 'archived' ? p.archived : !p.archived))
    if (view === 'favorites') list = list.filter((p) => p.favorite)
    if (view === 'recent') list = list.filter((p) => p.lastOpenedAt !== null || Date.now() - p.createdAt < 7 * 86400_000).slice(0, 20)
    if (f?.types) list = list.filter((p) => f.types!.includes(p.type))
    if (q) list = list.filter((p) => `${p.name} ${p.path} ${p.stack.join(' ')} ${p.category} ${p.description}`.toLowerCase().includes(q))
    return list
  }, [projects, view, filter, query])

  const importFolder = async (): Promise<void> => {
    const path = await invoke('app:pickDirectory', { title: 'Import a project folder' })
    if (!path) return
    const p = await run(invoke('projects:import', { path }))
    if (p) await openProject(p.id)
  }

  const counts = {
    recent: projects.filter((p) => !p.archived && (p.lastOpenedAt !== null || Date.now() - p.createdAt < 7 * 86400_000)).length,
    all: projects.filter((p) => !p.archived).length,
    favorites: projects.filter((p) => p.favorite && !p.archived).length,
    archived: projects.filter((p) => p.archived).length
  }

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <HeaderBar>
        <span style={{ fontWeight: 500 }}>{t('Projects')}</span>
        <div style={{ flex: 1 }} />
        <ModelPicker />
        <AiChip />
      </HeaderBar>
      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        <aside style={{ width: 230, borderInlineEnd: '1px solid var(--bd)', background: 'var(--s1)', padding: 10, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {(
            [
              ['recent', Clock, t('Recent')],
              ['all', Folder, t('All projects')],
              ['favorites', Star, t('Favorites')],
              ['archived', Archive, t('Archived')]
            ] as const
          ).map(([id, Icon, label]) => (
            <button key={id} className={`btn gh ${view === id ? 'on' : ''}`} style={{ justifyContent: 'flex-start', height: 30, color: view === id ? 'var(--tx)' : undefined, background: view === id ? 'var(--s3)' : undefined }} onClick={() => setView(id)}>
              <Icon className="i" />
              <span style={{ flex: 1, textAlign: 'start' }}>{label}</span>
              <span className="fa mono">{counts[id]}</span>
            </button>
          ))}
          <div style={{ flex: 1 }} />
          <div className="lbl" style={{ padding: '8px 10px 6px' }} title="Developer tools KAIIDE found on this computer">Tools on this computer</div>
          {tools === null && (
            <div className="row fa" style={{ padding: '0 10px' }}>
              <Spinner /> Detecting tools…
            </div>
          )}
          {tools
            ?.filter((x) => ['Node.js', 'Git', 'Python', 'Docker', 'Flutter', 'ADB (Android)', 'Ollama CLI'].includes(x.name))
            .map((x) => (
              <div key={x.name} className="row" style={{ padding: '3px 10px', fontSize: 12.5 }}>
                <span className={`dot ${x.available ? 'working' : 'not_configured'}`} />
                <span style={{ flex: 1 }}>{x.name}</span>
                <span className="mono fa">{x.available ? x.version : 'not found'}</span>
              </div>
            ))}
        </aside>
        <main style={{ flex: 1, overflow: 'auto', padding: '24px 28px' }}>
          <h1 style={{ fontSize: 20, fontWeight: 600, margin: '0 0 16px' }}>{t('Projects')}</h1>
          <div style={{ marginBottom: 16 }}>
            <AiSetupCard />
          </div>
          <div className="pn" style={{ padding: 12, marginBottom: 28 }}>
            <div className="lbl" style={{ marginBottom: 8 }}>{t('Start something new')}</div>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault()
                setDialog({ kind: 'ai', idea })
              }}
            >
              <div className="field" style={{ flex: 1, height: 36 }}>
                <Sparkles className="i t-accent" />
                <input value={idea} onChange={(e) => setIdea(e.target.value)} placeholder="Describe an app, e.g. a booking site for a barbershop with deposits" data-testid="idea-input" />
              </div>
              <button className="btn pri" style={{ height: 36 }} type="submit">
                <Sparkles className="i" /> {t('Create with AI')}
              </button>
            </form>
            <div className="row" style={{ marginTop: 10, flexWrap: 'wrap' }}>
              <button className="btn" onClick={() => setDialog({ kind: 'empty' })} data-testid="empty-project">
                <Plus className="i" /> {t('Empty project')}
              </button>
              <button className="btn" onClick={() => void importFolder()}>
                <FolderInput className="i" /> {t('Import local folder')}
              </button>
              <button className="btn" onClick={() => setDialog({ kind: 'clone' })}>
                <GitBranch className="i" /> {t('Clone Git repository')}
              </button>
              <span className="fa" style={{ fontSize: 12 }}>
                Importing only reads your folder. Nothing is changed until you approve it.
              </span>
            </div>
          </div>

          <div className="row" style={{ marginBottom: 10, flexWrap: 'wrap' }}>
            <b style={{ fontWeight: 600 }}>{view === 'recent' ? t('Recent') : view === 'all' ? t('All projects') : view === 'favorites' ? t('Favorites') : t('Archived')}</b>
            <div style={{ flex: 1 }} />
            <div className="field" style={{ width: 240 }}>
              <Search className="i fa" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Search projects')} />
            </div>
            <div className="seg">
              {FILTERS.map((f) => (
                <button key={f.id} className={filter === f.id ? 'on' : ''} onClick={() => setFilter(f.id)}>
                  {f.label}
                </button>
              ))}
            </div>
          </div>
          <div className="pn" style={{ overflow: 'hidden' }}>
            {visible.length === 0 ? (
              <Empty icon={Folder} title={projects.length ? 'No projects match' : 'No projects yet'}>
                {projects.length ? 'Try another filter or search.' : 'Describe an idea above, start an empty project, or import a folder you already have.'}
              </Empty>
            ) : (
              <table className="t">
                <thead>
                  <tr>
                    <th>Project</th>
                    <th>Type</th>
                    <th>Stack</th>
                    <th>Category</th>
                    <th>Modified</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {visible.map((p) => (
                    <ProjectRow key={p.id} p={p} />
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </main>
      </div>
      {dialog?.kind === 'ai' && <CreateWithAiDialog initialIdea={dialog.idea} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'empty' && <EmptyProjectDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'clone' && <CloneDialog onClose={() => setDialog(null)} />}
    </div>
  )
}

function ProjectRow({ p }: { p: Project }) {
  const t = useT()
  const openProject = useApp((s) => s.openProject)
  const run = useApp((s) => s.run)
  const Icon = typeIcon(p.type)
  const [editing, setEditing] = useState(false)
  return (
    <tr className="click" onDoubleClick={() => void openProject(p.id)}>
      <td>
        <div className="row" style={{ gap: 10 }}>
          <span style={{ width: 28, height: 28, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: '1px solid var(--bd)', borderRadius: 3, background: 'var(--s2)' }}>
            <Icon className="i mu" />
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>{p.name}</div>
            <div className="mono fa" style={{ fontSize: 11 }}>{shortPath(p.path)}</div>
          </div>
        </div>
      </td>
      <td>{TYPE_LABEL[p.type]}</td>
      <td className="mu">{p.stack.length ? p.stack.slice(0, 3).join(' · ') : <span className="fa">Not detected yet</span>}</td>
      <td>
        {editing ? (
          <input
            autoFocus
            className="field"
            defaultValue={p.category}
            onBlur={(e) => {
              setEditing(false)
              void run(invoke('projects:update', { id: p.id, patch: { category: e.target.value.trim() } }))
            }}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
        ) : (
          <button className="btn gh sm" onClick={() => setEditing(true)}>
            {p.category || <span className="fa">Add category</span>}
          </button>
        )}
      </td>
      <td className="mu">{ago(p.lastOpenedAt ?? p.updatedAt)}</td>
      <td style={{ textAlign: 'end', whiteSpace: 'nowrap' }}>
        <button className="btn gh sm ib" aria-label={p.favorite ? 'Remove from favorites' : 'Add to favorites'} title="Favorite" onClick={() => void run(invoke('projects:update', { id: p.id, patch: { favorite: !p.favorite } }))}>
          <Star className="i" style={p.favorite ? { fill: 'var(--y)', color: 'var(--y)' } : undefined} />
        </button>
        <button className="btn gh sm ib" aria-label={p.archived ? 'Unarchive' : 'Archive'} title={p.archived ? 'Unarchive' : 'Archive'} onClick={() => void run(invoke('projects:update', { id: p.id, patch: { archived: !p.archived } }))}>
          {p.archived ? <ArchiveRestore className="i" /> : <Archive className="i" />}
        </button>
        {p.archived && (
          <button className="btn gh sm ib" aria-label="Remove from KAIIDE" title="Remove from KAIIDE (files stay on disk)" onClick={() => void run(invoke('projects:remove', { id: p.id }))}>
            <Trash2 className="i" />
          </button>
        )}
        <button className="btn sm" style={{ marginInlineStart: 6 }} onClick={() => void openProject(p.id)}>
          {t('Open')}
        </button>
      </td>
    </tr>
  )
}

function ParentDirField({ value, onChange }: { value: string | null; onChange: (v: string) => void }) {
  return (
    <div className="row">
      <div className="field mono" style={{ flex: 1, color: value ? 'var(--tx)' : 'var(--fa)' }}>{value ? shortPath(value) : 'Choose where projects are saved'}</div>
      <button
        type="button"
        className="btn"
        onClick={async () => {
          const dir = await invoke('app:pickDirectory', { title: 'Where should the project folder be created?' })
          if (dir) onChange(dir)
        }}
      >
        <Folder className="i" /> Choose…
      </button>
    </div>
  )
}

function useParentDir(): [string | null, (v: string) => void] {
  const settings = useApp((s) => s.settings)
  const update = useApp((s) => s.updateSettings)
  const [dir, setDir] = useState<string | null>(settings?.projectsDir ?? null)
  return [
    dir,
    (v) => {
      setDir(v)
      void update({ projectsDir: v })
    }
  ]
}

function CreateWithAiDialog({ initialIdea, onClose }: { initialIdea: string; onClose: () => void }) {
  const run = useApp((s) => s.run)
  const openProject = useApp((s) => s.openProject)
  const model = useApp((s) => s.currentModel())
  const [idea, setIdea] = useState(initialIdea)
  const [loading, setLoading] = useState(false)
  const [rec, setRec] = useState<ProjectRecommendation | null>(null)
  const [stackText, setStackText] = useState('')
  const [stepsText, setStepsText] = useState('')
  const [dir, setDir] = useParentDir()
  const [creating, setCreating] = useState(false)

  const recommend = async (): Promise<void> => {
    setLoading(true)
    const r = await run(invoke('projects:recommend', { description: idea, model }))
    setLoading(false)
    if (r) {
      setRec(r)
      setStackText(r.stack.join(', '))
      setStepsText(r.steps.join('\n'))
    }
  }

  const create = async (startBuilding: boolean): Promise<void> => {
    if (!rec || !dir) return
    setCreating(true)
    const stack = stackText.split(',').map((s) => s.trim()).filter(Boolean)
    const steps = stepsText.split('\n').map((s) => s.trim()).filter(Boolean)
    const p = await run(invoke('projects:create', { name: rec.name, parentDir: dir, type: rec.type, description: idea, stack }))
    setCreating(false)
    if (!p) return
    onClose()
    await openProject(p.id)
    const prompt = `Build this project: ${idea}\n\nApproved stack: ${stack.join(', ') || 'your recommendation'}\nApproved steps:\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\nWhen the first version works, start the live preview.`
    useApp.getState().setMode('build')
    if (startBuilding) await useApp.getState().send(prompt, [])
    else useApp.getState().setDraft(prompt)
  }

  return (
    <Modal
      title="Create with AI"
      onClose={onClose}
      width={720}
      footer={
        rec ? (
          <>
            <button className="btn gh" onClick={() => setRec(null)}>
              Back
            </button>
            <button className="btn" disabled={!dir || creating} onClick={() => void create(false)}>
              Create project
            </button>
            <button className="btn pri" disabled={!dir || creating} onClick={() => void create(true)} data-testid="create-and-build">
              {creating ? <Spinner /> : <Sparkles className="i" />} Create and start building
            </button>
          </>
        ) : (
          <button className="btn pri" disabled={idea.trim().length < 3 || loading || !model} onClick={() => void recommend()}>
            {loading ? <Spinner /> : <Sparkles className="i" />} Recommend a plan
          </button>
        )
      }
    >
      {!rec ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="mu">Describe what you want to build. The AI recommends technologies, architecture and steps; you approve or change them before anything is created.</div>
          <textarea className="pn ta" style={{ padding: 10, minHeight: 120 }} value={idea} onChange={(e) => setIdea(e.target.value)} placeholder="A booking site for a barbershop with a gallery and opening hours" autoFocus />
          <div className="row fa" style={{ fontSize: 12 }}>
            Model: <span className="mono">{model ?? 'none selected'}</span>
            {!model && <span className="t-error">Choose a model in Settings &gt; AI models first.</span>}
          </div>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', gap: '10px 12px', alignItems: 'center' }}>
          <span className="chip sim" style={{ gridColumn: '1 / -1', justifySelf: 'start' }}>AI recommendation · review before creating</span>
          <label className="fa">Name</label>
          <input className="field" value={rec.name} onChange={(e) => setRec({ ...rec, name: e.target.value })} />
          <label className="fa">Type</label>
          <div className="field">
            <select value={rec.type} onChange={(e) => setRec({ ...rec, type: e.target.value as ProjectType })}>
              {PROJECT_TYPES.filter((x) => x !== 'unknown').map((x) => (
                <option key={x} value={x}>
                  {TYPE_LABEL[x]}
                </option>
              ))}
            </select>
          </div>
          <label className="fa">Summary</label>
          <div className="mu">{rec.summary}</div>
          <label className="fa">Stack</label>
          <input className="field" value={stackText} onChange={(e) => setStackText(e.target.value)} />
          <label className="fa" style={{ alignSelf: 'start' }}>Architecture</label>
          <textarea className="pn ta" style={{ padding: 8, minHeight: 70 }} value={rec.architecture} onChange={(e) => setRec({ ...rec, architecture: e.target.value })} />
          <label className="fa" style={{ alignSelf: 'start' }}>Steps</label>
          <textarea className="pn ta mono" style={{ padding: 8, minHeight: 110 }} value={stepsText} onChange={(e) => setStepsText(e.target.value)} />
          <label className="fa">Location</label>
          <ParentDirField value={dir} onChange={setDir} />
        </div>
      )}
    </Modal>
  )
}

function EmptyProjectDialog({ onClose }: { onClose: () => void }) {
  const run = useApp((s) => s.run)
  const openProject = useApp((s) => s.openProject)
  const [name, setName] = useState('')
  const [type, setType] = useState<ProjectType>('website')
  const [description, setDescription] = useState('')
  const [dir, setDir] = useParentDir()
  const create = async (): Promise<void> => {
    if (!dir) return
    const p = await run(invoke('projects:create', { name, parentDir: dir, type, description, stack: [] }))
    if (p) {
      onClose()
      await openProject(p.id)
    }
  }
  return (
    <Modal
      title="Empty project"
      onClose={onClose}
      footer={
        <button className="btn pri" disabled={!name.trim() || !dir} onClick={() => void create()} data-testid="create-empty">
          Create
        </button>
      }
    >
      <div style={{ display: 'grid', gridTemplateColumns: '120px 1fr', gap: '10px 12px', alignItems: 'center' }}>
        <label className="fa">Name</label>
        <input className="field" value={name} onChange={(e) => setName(e.target.value)} autoFocus data-testid="project-name" />
        <label className="fa">Type</label>
        <div className="field">
          <select value={type} onChange={(e) => setType(e.target.value as ProjectType)}>
            {PROJECT_TYPES.filter((x) => x !== 'unknown').map((x) => (
              <option key={x} value={x}>
                {TYPE_LABEL[x]}
              </option>
            ))}
          </select>
        </div>
        <label className="fa">Description</label>
        <input className="field" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" />
        <label className="fa">Location</label>
        <ParentDirField value={dir} onChange={setDir} />
      </div>
      <div className="fa" style={{ marginTop: 12, fontSize: 12 }}>KAIIDE creates the folder, a README and turns on version history (Git) so every AI change can be undone.</div>
    </Modal>
  )
}

function CloneDialog({ onClose }: { onClose: () => void }) {
  const run = useApp((s) => s.run)
  const openProject = useApp((s) => s.openProject)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [dir, setDir] = useParentDir()
  const clone = async (): Promise<void> => {
    if (!dir) return
    setBusy(true)
    const p = await run(invoke('projects:clone', { url, parentDir: dir }))
    setBusy(false)
    if (p) {
      onClose()
      await openProject(p.id)
    }
  }
  return (
    <Modal
      title="Clone Git repository"
      onClose={onClose}
      footer={
        <button className="btn pri" disabled={!url.trim() || !dir || busy} onClick={() => void clone()}>
          {busy && <Spinner />} Clone
        </button>
      }
    >
      <div style={{ display: 'grid', gridTemplateColumns: '120px 1fr', gap: '10px 12px', alignItems: 'center' }}>
        <label className="fa">Repository URL</label>
        <input className="field mono" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/user/repo.git" autoFocus />
        <label className="fa">Location</label>
        <ParentDirField value={dir} onChange={setDir} />
      </div>
      <div className="fa" style={{ marginTop: 12, fontSize: 12 }}>Cloning uses your Git installation and its saved credentials. This contacts the remote server.</div>
    </Modal>
  )
}
