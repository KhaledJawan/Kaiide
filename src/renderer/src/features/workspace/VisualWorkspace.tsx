import { ChevronDown, Plus, RefreshCw } from 'lucide-react'
import type { ProjectSection, SectionId, StatusTone } from '@shared/types'
import { useApp } from '../../store/app'
import { invoke } from '../../lib/api'
import { useT } from '../../lib/i18n'
import { ErrorBoundary, Menu, SECTION_ICONS, Spinner, STATUS_LABEL } from '../../components/ui'
import { OverviewSection } from './OverviewSection'
import { PreviewSection } from './PreviewSection'
import { DetailSection } from './DetailSections'

const VISIBLE_TABS = 7

/** Live status of the preview section comes from the runtime, not from static analysis. */
export function useSections(): ProjectSection[] {
  const analysis = useApp((s) => s.analysis)
  const processes = useApp((s) => s.processes)
  if (!analysis) return []
  const server = [...processes].reverse().find((p) => p.kind !== 'command')
  // Areas from later versions are not shown as tabs: a tab should always lead somewhere useful.
  return analysis.sections.filter((sec) => sec.implemented !== false).map((sec) => {
    if (sec.id !== 'preview' || !server) return sec
    const tone: StatusTone = server.status === 'running' ? 'working' : server.status === 'starting' || server.status === 'installing' ? 'in_progress' : server.status === 'error' ? 'error' : sec.status
    return { ...sec, status: tone, summary: server.url ?? sec.summary }
  })
}

export function VisualWorkspace({ dragging }: { dragging: boolean }) {
  const t = useT()
  const section = useApp((s) => s.section)
  const setSection = useApp((s) => s.setSection)
  const analysis = useApp((s) => s.analysis)
  const projectId = useApp((s) => s.projectId)
  const run = useApp((s) => s.run)
  const sections = useSections()
  const visible = sections.slice(0, VISIBLE_TABS)
  const more = sections.slice(VISIBLE_TABS)
  const active = sections.find((s) => s.id === section) ?? sections[0]

  return (
    <>
      <nav style={{ display: 'flex', alignItems: 'center', gap: 2, padding: '0 8px', borderBottom: '1px solid var(--bd)', background: 'var(--s1)', minHeight: 40, flex: 'none' }} aria-label="Project sections">
        {!analysis && (
          <span className="row fa" style={{ paddingInline: 8 }}>
            <Spinner /> Analysing project…
          </span>
        )}
        {visible.map((s) => (
          <SectionTab key={s.id} s={s} active={section === s.id} onClick={() => setSection(s.id)} label={t(s.label)} />
        ))}
        {more.length > 0 && (
          <Menu
            trigger={(toggle) => (
              <button className={`sn ${more.some((m) => m.id === section) ? 'on' : ''}`} onClick={toggle}>
                {more.length} more
                <span className={`dot ${worst(more)}`} />
                <ChevronDown className="i" />
              </button>
            )}
          >
            {(close) =>
              more.map((s) => {
                const Icon = SECTION_ICONS[s.id]
                return (
                  <button
                    key={s.id}
                    onClick={() => {
                      setSection(s.id)
                      close()
                    }}
                  >
                    <Icon className="i" />
                    <span style={{ flex: 1 }}>{t(s.label)}</span>
                    <span className={`dot ${s.status}`} />
                  </button>
                )
              })
            }
          </Menu>
        )}
        <div style={{ flex: 1 }} />
        {projectId && (
          <button className="btn gh sm" title="Analyse the project again" onClick={() => void run(invoke('analysis:rescan', { projectId }))}>
            <RefreshCw className="i" /> {t('Rescan')}
          </button>
        )}
      </nav>
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', background: 'var(--bg)' }}>
        <ErrorBoundary label={active?.label ?? 'Section'}>
          {active?.id === 'overview' && <OverviewSection />}
          {active?.id === 'preview' && <PreviewSection dragging={dragging} />}
          {active && active.id !== 'overview' && active.id !== 'preview' && <DetailSection section={active} />}
        </ErrorBoundary>
      </div>
    </>
  )
}

function worst(list: ProjectSection[]): StatusTone {
  const order: StatusTone[] = ['error', 'attention', 'in_progress', 'working', 'not_configured']
  return order.find((o) => list.some((s) => s.status === o)) ?? 'not_configured'
}

function SectionTab({ s, active, onClick, label }: { s: ProjectSection; active: boolean; onClick: () => void; label: string }) {
  const Icon = SECTION_ICONS[s.id]
  return (
    <button className={`sn ${active ? 'on' : ''}`} onClick={onClick} title={`${label}: ${STATUS_LABEL[s.status]} · ${s.summary}`} data-testid={`tab-${s.id}`}>
      <Icon className="i" />
      {label}
      <span className={`dot ${s.status}`} aria-label={STATUS_LABEL[s.status]} />
    </button>
  )
}

/** Header used by every section page, with the "add to context" action. */
export function SectionHeader({ id, title, children }: { id: SectionId; title: string; children?: React.ReactNode }) {
  const addContext = useApp((s) => s.addContext)
  const tags = useApp((s) => s.contextTags)
  const selected = tags.some((t) => t.kind === 'section' && t.id === id)
  return (
    <div className="row" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
      <h2 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>{title}</h2>
      {children}
      <div style={{ flex: 1 }} />
      <button className={`btn sm ${selected ? 'on' : ''}`} disabled={selected} onClick={() => addContext({ kind: 'section', id, label: title })} data-testid={`add-context-${id}`}>
        <Plus className="i" /> {selected ? 'In context' : 'Add to AI context'}
      </button>
    </div>
  )
}
