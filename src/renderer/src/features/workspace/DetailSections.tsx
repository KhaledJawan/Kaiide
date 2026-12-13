import type { ReactNode } from 'react'
import { AlertTriangle, Info, XCircle, Sparkles } from 'lucide-react'
import type { ProjectSection, SectionId, Technology } from '@shared/types'
import { useApp } from '../../store/app'
import { useT } from '../../lib/i18n'
import { Empty, NotImplemented, Panel, Status } from '../../components/ui'
import { SectionHeader } from './VisualWorkspace'

const TECH_CATS: Partial<Record<SectionId, Technology['category'][]>> = {
  frontend: ['framework', 'styling', 'language'],
  backend: ['framework', 'runtime', 'language'],
  database: ['database'],
  auth: ['auth'],
  testing: ['testing'],
  deployment: ['deployment'],
  'design-system': ['styling']
}

const LATER: Partial<Record<SectionId, { phase: number; what: string }>> = {
  database: { phase: 2, what: 'Live connections, table browser, ER diagrams, data previews and migrations' },
  api: { phase: 2, what: 'API explorer with request testing and history' },
  'design-system': { phase: 2, what: 'Visual editing of design tokens written back to project files' },
  assets: { phase: 2, what: 'Asset previews, import, replace and unused-asset detection' },
  testing: { phase: 2, what: 'Running tests from here with results history and coverage' },
  deployment: { phase: 6, what: 'Deployment providers and deployment history' },
  auth: { phase: 2, what: 'Roles, permissions and session configuration analysis' },
  backend: { phase: 2, what: 'Business logic modules and background task analysis' }
}

export function DetailSection({ section }: { section: ProjectSection }) {
  const t = useT()
  const analysis = useApp((s) => s.analysis)
  const setDraft = useApp((s) => s.setDraft)
  const setMode = useApp((s) => s.setMode)
  const addContext = useApp((s) => s.addContext)
  if (!analysis) return null
  if (!section.implemented) {
    return (
      <div style={{ overflow: 'auto', flex: 1, padding: '16px 20px' }}>
        <NotImplemented title={section.label} phase={3}>
          Local embeddings, project and global memory, and knowledge you can inspect, edit and delete. Conversations are already stored locally and persist between sessions.
        </NotImplemented>
      </div>
    )
  }
  const cats = TECH_CATS[section.id]
  const techs = cats ? analysis.technologies.filter((x) => cats.includes(x.category)) : []
  const findings = analysis.findings.filter((f) => f.section === section.id)
  const later = LATER[section.id]
  const ask = (prompt: string, mode: 'ask' | 'build' = 'ask'): void => {
    addContext({ kind: 'section', id: section.id, label: section.label })
    setMode(mode)
    setDraft(prompt)
  }

  let body: ReactNode = null
  switch (section.id) {
    case 'frontend':
      body = (
        <Panel title={<><b>Pages and routes</b><span className="fa">{analysis.routes.filter((r) => r.kind !== 'api').length}</span></>}>
          <RoutesTable kinds={['page', 'static']} />
        </Panel>
      )
      break
    case 'backend':
    case 'api':
      body = (
        <Panel title={<><b>Endpoints</b><span className="fa">{analysis.apiEndpoints.length}</span></>}>
          {analysis.apiEndpoints.length === 0 ? (
            <div className="fa" style={{ padding: 12 }}>No endpoints detected.</div>
          ) : (
            <table className="t">
              <thead>
                <tr>
                  <th>Method</th>
                  <th>Path</th>
                  <th>File</th>
                </tr>
              </thead>
              <tbody>
                {analysis.apiEndpoints.slice(0, 200).map((e, i) => (
                  <tr key={i}>
                    <td className="mono">{e.method}</td>
                    <td className="mono">{e.path}</td>
                    <td className="mono fa">
                      {e.file}:{e.line}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      )
      break
    case 'design-system': {
      const colors = analysis.designTokens.filter((d) => /^(#|rgb|hsl|oklch)/i.test(d.value))
      const others = analysis.designTokens.filter((d) => !colors.includes(d))
      body = (
        <>
          <Panel title={<><b>Colour tokens</b><span className="fa">{colors.length}</span></>}>
            {colors.length === 0 && <div className="fa" style={{ padding: 12 }}>No colour custom properties found.</div>}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}>
              {colors.slice(0, 120).map((c, i) => (
                <div key={i} className="row" style={{ padding: '6px 12px', borderBottom: '1px solid var(--bd)' }}>
                  <span style={{ width: 16, height: 16, background: c.value, border: '1px solid var(--bd2)', flex: 'none' }} />
                  <span className="mono" style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }} title={`${c.name} in ${c.file}`}>{c.name}</span>
                  <span className="mono fa">{c.value}</span>
                </div>
              ))}
            </div>
          </Panel>
          {others.length > 0 && (
            <Panel title={<><b>Other tokens</b><span className="fa">{others.length}</span></>}>
              <table className="t">
                <tbody>
                  {others.slice(0, 120).map((c, i) => (
                    <tr key={i}>
                      <td className="mono">{c.name}</td>
                      <td className="mono mu">{c.value}</td>
                      <td className="mono fa">{c.file}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          )}
        </>
      )
      break
    }
    case 'assets':
      body = (
        <Panel title={<><b>Asset files</b><span className="fa">{analysis.assets.length}</span></>}>
          <table className="t">
            <tbody>
              {analysis.assets.slice(0, 300).map((a) => (
                <tr key={a.file}>
                  <td className="mono">{a.file}</td>
                  <td className="mu">{a.kind}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )
      break
    case 'testing':
      body = (
        <Panel title={<><b>Test files</b><span className="fa">{analysis.testFiles.length}</span></>}>
          {analysis.testFiles.length === 0 ? (
            <div style={{ padding: 12 }}>
              <div className="fa" style={{ marginBottom: 8 }}>No tests found.</div>
              <button className="btn sm" onClick={() => ask('Propose and write tests for the most important behaviour of this project.', 'build')}>
                <Sparkles className="i" /> Write tests with AI
              </button>
            </div>
          ) : (
            <>
              {analysis.testFiles.slice(0, 200).map((f) => (
                <div key={f} className="li mono" style={{ padding: '5px 12px' }}>{f}</div>
              ))}
              <div style={{ padding: 12 }}>
                <span className="fa">Test script: </span>
                <span className="mono">{analysis.scripts.test ?? 'none'}</span>
                {analysis.scripts.test && (
                  <button className="btn sm" style={{ marginInlineStart: 10 }} onClick={() => ask('Run the test suite with run_command and explain the results.', 'build')}>
                    <Sparkles className="i" /> Run tests with AI
                  </button>
                )}
              </div>
            </>
          )}
        </Panel>
      )
      break
    case 'deployment':
      body = (
        <Panel title={<><b>Environment variable names</b><span className="fa">values are never shown</span></>}>
          {analysis.envVarNames.length === 0 ? (
            <div className="fa" style={{ padding: 12 }}>No environment variables referenced.</div>
          ) : (
            <div className="row" style={{ flexWrap: 'wrap', gap: 4, padding: 12 }}>
              {analysis.envVarNames.map((n) => (
                <span key={n} className="chip mono">{n}</span>
              ))}
            </div>
          )}
        </Panel>
      )
      break
    case 'dependencies':
      body = (
        <Panel title={<><b>package.json</b><span className="fa">{analysis.dependencies.length} packages</span></>}>
          <table className="t">
            <thead>
              <tr>
                <th>Package</th>
                <th>Version range</th>
                <th>Kind</th>
              </tr>
            </thead>
            <tbody>
              {analysis.dependencies.map((d) => (
                <tr key={d.name + d.dev}>
                  <td className="mono">{d.name}</td>
                  <td className="mono mu">{d.version}</td>
                  <td className="fa">{d.dev ? 'development' : 'runtime'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="fa" style={{ padding: '8px 12px', fontSize: 12 }}>Checks for outdated or vulnerable packages are coming in a later version.</div>
        </Panel>
      )
      break
    default:
      body = null
  }

  return (
    <div style={{ overflow: 'auto', flex: 1, padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
      <SectionHeader id={section.id} title={t(section.label)}>
        <Status tone={section.status} />
        <span className="fa" style={{ fontSize: 12 }}>{section.summary}</span>
      </SectionHeader>
      {techs.length > 0 && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 4 }}>
          <span className="lbl" style={{ marginInlineEnd: 4 }}>Detected</span>
          {techs.map((x) => (
            <span key={x.name} className="chip" title={x.evidence.map((e) => e.file).join('\n')}>
              {x.name} {x.version && <span className="fa mono">{x.version}</span>}
            </span>
          ))}
        </div>
      )}
      {findings.length > 0 && (
        <Panel title={<b>Findings</b>}>
          {findings.map((f) => (
            <div key={f.id} className="li" style={{ alignItems: 'flex-start' }}>
              {f.severity === 'error' ? <XCircle className="i t-error" /> : f.severity === 'warning' ? <AlertTriangle className="i t-attention" /> : <Info className="i fa" />}
              <div style={{ flex: 1 }}>
                <div>{f.title}</div>
                <div className="fa" style={{ fontSize: 12 }}>{f.detail}</div>
              </div>
              <button className="btn sm" onClick={() => ask(`Fix this problem: ${f.title}. ${f.detail}`, 'build')}>
                <Sparkles className="i" /> Fix with AI
              </button>
            </div>
          ))}
        </Panel>
      )}
      {body}
      {section.evidence.length > 0 && (
        <Panel title={<><b>Evidence</b><span className="fa">files behind these findings</span></>}>
          {section.evidence.map((e, i) => (
            <div key={i} className="li" style={{ padding: '5px 12px' }}>
              <span className="mono" style={{ flex: 1 }}>{e.file}</span>
              {e.detail && <span className="fa" style={{ fontSize: 12 }}>{e.detail}</span>}
            </div>
          ))}
        </Panel>
      )}
      {later && (
        <div className="pn" style={{ padding: 12, borderStyle: 'dashed' }}>
          <span className="chip sim" title={`Roadmap phase ${later.phase}`}>Coming later</span> <span className="mu">{later.what}.</span>
        </div>
      )}
      {!body && findings.length === 0 && section.evidence.length === 0 && <Empty title="Nothing more detected here" />}
    </div>
  )
}

function RoutesTable({ kinds }: { kinds: ('page' | 'static' | 'api')[] }) {
  const analysis = useApp((s) => s.analysis)
  const routes = analysis?.routes.filter((r) => kinds.includes(r.kind)) ?? []
  if (routes.length === 0) return <div className="fa" style={{ padding: 12 }}>No pages detected.</div>
  return (
    <table className="t">
      <thead>
        <tr>
          <th>Route</th>
          <th>File</th>
          <th>Kind</th>
        </tr>
      </thead>
      <tbody>
        {routes.slice(0, 300).map((r) => (
          <tr key={r.path + r.file}>
            <td className="mono">{r.path || '/'}</td>
            <td className="mono fa">{r.file}</td>
            <td className="fa">{r.kind}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
