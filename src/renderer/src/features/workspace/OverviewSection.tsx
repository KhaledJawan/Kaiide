import { useEffect, useState } from 'react'
import { AlertTriangle, XCircle, Info, Sparkles, RotateCcw, GitBranch, Play, Square, History as HistoryIcon, ArrowRight } from 'lucide-react'
import type { Finding, ProjectComponent, SectionId } from '@shared/types'
import { useApp } from '../../store/app'
import { invoke } from '../../lib/api'
import { ago, clock } from '../../lib/format'
import { useT } from '../../lib/i18n'
import { Empty, Modal, Panel, SECTION_ICONS, Status } from '../../components/ui'
import { useSections, SectionHeader } from './VisualWorkspace'

function useAskAi() {
  const addContext = useApp((s) => s.addContext)
  const setDraft = useApp((s) => s.setDraft)
  const setMode = useApp((s) => s.setMode)
  return (section: SectionId, label: string, prompt: string, mode: 'ask' | 'build' | 'plan' = 'ask') => {
    addContext({ kind: 'section', id: section, label })
    setMode(mode)
    setDraft(prompt)
  }
}

export function OverviewSection() {
  const t = useT()
  const project = useApp((s) => s.projects.find((p) => p.id === s.projectId))
  const analysis = useApp((s) => s.analysis)
  const processes = useApp((s) => s.processes)
  const checkpoints = useApp((s) => s.checkpoints)
  const git = useApp((s) => s.git)
  const run = useApp((s) => s.run)
  const sections = useSections()
  const ask = useAskAi()
  const [restore, setRestore] = useState<string | null>(null)
  if (!project) return null
  if (!analysis) return <Empty title="Analysing the project">KAIIDE is scanning files, manifests and configuration.</Empty>

  const services = processes.filter((p) => p.kind !== 'command').slice(-5).reverse()
  const findings = [...analysis.findings].sort((a, b) => sevRank(a) - sevRank(b))
  const missing = sections.filter((s) => s.status === 'not_configured' && s.implemented && s.id !== 'preview')
  const isEmpty = analysis.technologies.length === 0 && analysis.components.length === 0 && analysis.routes.length === 0 && analysis.fileCount <= 3

  return (
    <div style={{ overflow: 'auto', flex: 1, padding: '16px 20px' }}>
      <SectionHeader id="overview" title={project.name}>
        {analysis.detectedType !== 'unknown' && <span className="chip">{analysis.detectedType.replace('-', ' ')}</span>}
        <span className="fa" style={{ fontSize: 12 }}>Analysed {ago(analysis.analyzedAt)} · {analysis.fileCount} files{analysis.truncated ? ' (scan limit reached)' : ''}</span>
      </SectionHeader>
      {project.description && <p className="mu" style={{ margin: '0 0 12px', maxWidth: 760 }}>{project.description}</p>}
      {!isEmpty && <div className="row" style={{ flexWrap: 'wrap', gap: 4, marginBottom: 16 }}>
        <span className="lbl" style={{ marginInlineEnd: 4 }} title="Technologies KAIIDE found in your project files">Built with</span>
        {analysis.technologies.length === 0 && <span className="fa">Nothing recognised yet</span>}
        {analysis.technologies.map((tech) => (
          <span key={tech.name} className="chip" title={tech.evidence.map((e) => e.file + (e.detail ? ` (${e.detail})` : '')).join('\n')}>
            {tech.name}
            {tech.version && <span className="fa mono">{tech.version}</span>}
          </span>
        ))}
      </div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.6fr) minmax(0, 1fr)', gap: 14, alignItems: 'start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {isEmpty ? (
            <Panel title={<b>This project is empty</b>}>
              <div className="mu" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div>Tell the assistant on the left what you want, for example "Create a one-page website for my bakery". It writes the files, asks you before each change, and starts your app here in Live Preview.</div>
                <div>Once there is code, this page shows what the project is built with, its pages, problems KAIIDE found, and what is still missing.</div>
                <div>
                  <button className="btn sm pri" onClick={() => useApp.getState().setDraft('Create a one-page website for my business with a hero, services and contact section')}>
                    Try an example request
                  </button>
                </div>
              </div>
            </Panel>
          ) : (<>
          <Panel title={<><b>Architecture</b><span className="fa">Detected from the codebase</span></>}>
            <Architecture components={analysis.components} />
          </Panel>
          <Panel title={<><b>Status by area</b><span className="fa">From static checks and running services. No scores.</span></>}>
            <table className="t">
              <thead>
                <tr>
                  <th>Area</th>
                  <th>Status</th>
                  <th>Why</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {sections
                  .filter((s) => s.id !== 'overview')
                  .map((s) => {
                    const Icon = SECTION_ICONS[s.id]
                    return (
                      <tr key={s.id}>
                        <td>
                          <span className="row">
                            <Icon className="i mu" /> {t(s.label)}
                          </span>
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>{s.implemented ? <Status tone={s.status} /> : <span className="chip sim">Coming later</span>}</td>
                        <td className="mu">{s.summary}</td>
                        <td style={{ textAlign: 'end' }}>
                          {s.implemented && (
                            <button className="btn gh sm" onClick={() => ask(s.id, s.label, `Explain the current state of ${s.label} in this project and what I should improve.`)}>
                              <Sparkles className="i" /> Ask AI
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
              </tbody>
            </table>
          </Panel>
          <Panel
            title={
              <>
                <b>Errors and warnings</b>
                <span className="chip">
                  <span className="dot error" /> {findings.filter((f) => f.severity === 'error').length} errors
                </span>
                <span className="chip">
                  <span className="dot attention" /> {findings.filter((f) => f.severity === 'warning').length} warnings
                </span>
              </>
            }
          >
            {findings.length === 0 && <div className="fa" style={{ padding: 12 }}>Static checks found no problems.</div>}
            {findings.slice(0, 30).map((f) => (
              <div key={f.id} className="li" style={{ alignItems: 'flex-start' }}>
                {f.severity === 'error' ? <XCircle className="i t-error" /> : f.severity === 'warning' ? <AlertTriangle className="i t-attention" /> : <Info className="i fa" />}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div>{f.title}</div>
                  <div className="fa" style={{ fontSize: 12 }}>{f.detail}</div>
                  {f.evidence[0] && <div className="mono fa" style={{ fontSize: 11 }}>{f.evidence.map((e) => e.file).join(', ')}</div>}
                </div>
                <span className="chip" title="Found by deterministic analysis">verified</span>
                <button className="btn sm" onClick={() => ask(f.section, sectionLabel(f.section), `Fix this problem: ${f.title}. ${f.detail}`, 'build')}>
                  <Sparkles className="i" /> Fix with AI
                </button>
              </div>
            ))}
          </Panel>
          </>)}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Panel title={<b>Running now</b>}>
            {services.length === 0 && <div className="fa" style={{ padding: 12 }}>Nothing is running. {analysis.devCommand ? 'Press Run app in the top bar to start it.' : 'There is nothing to run yet.'}</div>}
            {services.map((p) => (
              <div key={p.id} className="li">
                <Status tone={p.status === 'running' ? 'working' : p.status === 'starting' ? 'in_progress' : p.status === 'error' ? 'error' : 'not_configured'} label={p.label} />
                <div style={{ flex: 1 }} />
                <span className="mono fa">{p.port ? `:${p.port}` : p.status}</span>
                {['running', 'starting'].includes(p.status) ? (
                  <button className="btn gh sm ib" aria-label="Stop" onClick={() => void run(invoke('runtime:stop', { processId: p.id }))}>
                    <Square className="i" />
                  </button>
                ) : null}
              </div>
            ))}
            {services.length === 0 && analysis.devCommand && !analysis.devCommand.needsInstall && (
              <div style={{ padding: '0 12px 12px' }}>
                <button className="btn sm" onClick={() => void run(invoke('runtime:start', { projectId: project.id }))}>
                  <Play className="i" /> Start {analysis.devCommand.kind === 'static' ? 'static server' : `npm run ${analysis.devCommand.script}`}
                </button>
              </div>
            )}
          </Panel>
          {!isEmpty && <Panel title={<b>Missing or not configured</b>}>
            {missing.length === 0 && <div className="fa" style={{ padding: 12 }}>{isEmpty ? 'Nothing to check yet.' : 'Nothing missing in the areas KAIIDE checks.'}</div>}
            {missing.map((s) => (
              <div key={s.id} className="li">
                <Status tone="not_configured" label={t(s.label)} />
                <span className="fa" style={{ flex: 1, fontSize: 12 }}>{s.summary}</span>
                <button className="btn sm" onClick={() => ask(s.id, s.label, `Does this project need ${s.label.toLowerCase()}? If so, propose how to set it up.`, 'plan')}>
                  <Sparkles className="i" /> Plan with AI
                </button>
              </div>
            ))}
          </Panel>}
          <Panel
            title={
              <>
                <HistoryIcon className="i" />
                <b style={{ whiteSpace: 'nowrap' }}>{t('Version history')}</b>
                {git?.isRepo && (
                  <span className="fa row" style={{ gap: 4 }}>
                    <GitBranch className="i" /> {git.branch}
                  </span>
                )}
              </>
            }
            extra={
              git?.isRepo ? (
                <button className="btn gh sm" onClick={() => void run(invoke('git:createCheckpoint', { projectId: project.id, message: `Manual checkpoint ${new Date().toLocaleString()}` }))}>
                  Save version
                </button>
              ) : null
            }
          >
            {git && !git.gitAvailable && <div className="fa" style={{ padding: 12 }}>Git is not installed, so KAIIDE can't save versions. Install Git to be able to undo AI changes.</div>}
            {git?.gitAvailable && !git.isRepo && (
              <div style={{ padding: 12 }}>
                <div className="mu" style={{ marginBottom: 8 }}>Version history is off. Turn it on so KAIIDE saves a version before every AI change and you can always go back.</div>
                <button className="btn sm" onClick={async () => {
                  const g = await run(invoke('git:init', { projectId: project.id }))
                  if (g) useApp.setState({ git: g })
                }}>
                  Turn on version history
                </button>
              </div>
            )}
            {git?.isRepo && checkpoints.length === 0 && <div className="fa" style={{ padding: 12 }}>No checkpoints yet.</div>}
            {checkpoints.slice(0, 12).map((c) => (
              <div key={c.id} className="li" data-testid="checkpoint">
                <span className="mono fa" style={{ width: 44 }}>{clock(c.createdAt)}</span>
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.message}>
                  {c.message}
                </span>
                <span className="chip">{c.source === 'agent' ? 'AI' : c.source === 'restore-safety' ? 'safety' : c.source === 'project-created' ? 'created' : 'you'}</span>
                <button className="btn gh sm ib" aria-label={`Restore ${c.message}`} title={t('Restore')} onClick={() => setRestore(c.id)} data-testid="restore-checkpoint">
                  <RotateCcw className="i" />
                </button>
              </div>
            ))}
          </Panel>
          {!isEmpty && <Panel title={<b>Languages</b>}>
            {analysis.languages.slice(0, 8).map((l) => (
              <div key={l.name} className="li" style={{ padding: '5px 12px' }}>
                <span style={{ flex: 1 }}>{l.name}</span>
                <span className="mono fa">{l.files} files</span>
              </div>
            ))}
            {analysis.languages.length === 0 && <div className="fa" style={{ padding: 12 }}>No source files yet.</div>}
          </Panel>}
        </div>
      </div>
      {restore && (
        <RestoreDialog
          checkpointId={restore}
          onClose={() => setRestore(null)}
          onConfirm={async () => {
            setRestore(null)
            const r = await run(invoke('git:restore', { projectId: project.id, checkpointId: restore }))
            if (r) useApp.getState().toast('Version restored. The state before restoring was saved too, so you can undo this.', 'info')
          }}
        />
      )}
    </div>
  )
}

function RestoreDialog({ checkpointId, onClose, onConfirm }: { checkpointId: string; onClose: () => void; onConfirm: () => void }) {
  const projectId = useApp((s) => s.projectId)
  const cp = useApp((s) => s.checkpoints.find((c) => c.id === checkpointId))
  const [changes, setChanges] = useState<{ file: string; kind: string }[] | null>(null)
  useEffect(() => {
    if (projectId) void invoke('git:changes', { projectId, checkpointId }).then(setChanges).catch(() => setChanges([]))
  }, [projectId, checkpointId])
  return (
    <Modal
      title="Go back to this version?"
      onClose={onClose}
      footer={
        <>
          <button className="btn gh" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri" onClick={onConfirm} data-testid="confirm-restore">
            Restore
          </button>
        </>
      }
    >
      <p style={{ marginTop: 0 }}>{cp?.message}</p>
      <p className="mu">Your project files go back to how they were in this version. KAIIDE first saves the current state, so you can undo this. Files such as node_modules and .env are not touched.</p>
      <div className="lbl" style={{ margin: '8px 0 4px' }}>Files that will change</div>
      {changes === null && <div className="fa">Comparing…</div>}
      {changes?.length === 0 && <div className="fa">No differences.</div>}
      {changes?.slice(0, 30).map((c) => (
        <div key={c.file} className="mono" style={{ fontSize: 12 }}>
          {c.kind === 'created' ? 'remove ' : c.kind === 'deleted' ? 'bring back ' : 'revert '} {c.file}
        </div>
      ))}
    </Modal>
  )
}

function sevRank(f: Finding): number {
  return f.severity === 'error' ? 0 : f.severity === 'warning' ? 1 : 2
}

function sectionLabel(id: SectionId): string {
  return id.replace('-', ' ').replace(/^./, (c) => c.toUpperCase())
}

function Architecture({ components }: { components: ProjectComponent[] }) {
  if (components.length === 0) return <div className="fa" style={{ padding: 12 }}>No components detected yet. The architecture appears once the project has code.</div>
  return (
    <div style={{ padding: 16, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
      {components.map((c, i) => (
        <div key={c.id} className="row" style={{ gap: 10 }}>
          {i > 0 && <ArrowRight className="i fa flip-rtl" />}
          <div style={{ border: '1px solid var(--bd2)', background: 'var(--s2)', padding: '8px 10px', minWidth: 150, borderRadius: 2 }}>
            <div className="row" style={{ gap: 6, fontWeight: 600 }}>
              <span className={`dot ${c.status}`} /> {c.name}
            </div>
            <div className="fa" style={{ fontSize: 12 }}>{[c.technologies.slice(0, 3).join(' · '), c.description].filter(Boolean).join(' · ')}</div>
          </div>
        </div>
      ))}
      <div className="fa" style={{ width: '100%', fontSize: 11.5 }}>An interactive project map is coming in a later version.</div>
    </div>
  )
}
