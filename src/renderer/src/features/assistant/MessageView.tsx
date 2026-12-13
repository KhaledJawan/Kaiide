import type React from 'react'
import { useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Check, X, Ban, Clock, Sparkles, RotateCcw, Eye, Hammer, ChevronRight, Image as ImageIcon, FileText, ShieldQuestion } from 'lucide-react'
import type { ChatMessage, ToolActivity } from '@shared/types'
import { useApp } from '../../store/app'
import { invoke } from '../../lib/api'
import { modelLabel } from '../../lib/format'
import { useT } from '../../lib/i18n'
import { Modal, Spinner } from '../../components/ui'

export function MessageView({ message: m, isLast, busy }: { message: ChatMessage; isLast: boolean; busy: boolean }) {
  if (m.role === 'user') {
    return (
      <div style={{ alignSelf: 'flex-end', maxWidth: '88%', display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-end' }} data-testid="user-message">
        {(m.context.length > 0 || m.attachments.length > 0) && (
          <div className="row" style={{ gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {m.context.map((c) => (
              <span key={`${c.kind}${c.id}`} className="chip">
                <span style={{ textTransform: 'capitalize' }}>{c.kind}</span> <b>{c.label}</b>
              </span>
            ))}
            {m.attachments.map((a) => (
              <span key={a.name} className="chip">
                {a.kind === 'image' ? <ImageIcon className="i" style={{ width: 11 }} /> : <FileText className="i" style={{ width: 11 }} />} {a.name}
              </span>
            ))}
          </div>
        )}
        <div style={{ background: 'var(--s3)', border: '1px solid var(--bd)', padding: '8px 10px', borderRadius: 3, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{m.content}</div>
      </div>
    )
  }
  return <AssistantMessage m={m} isLast={isLast} busy={busy} />
}

function AssistantMessage({ m, isLast, busy }: { m: ChatMessage; isLast: boolean; busy: boolean }) {
  const t = useT()
  const retry = useApp((s) => s.retry)
  const setMode = useApp((s) => s.setMode)
  const send = useApp((s) => s.send)
  const streaming = m.status === 'streaming'
  const isPlan = m.mode === 'plan' && m.status === 'complete' && /implementation plan/i.test(m.content)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="assistant-message" data-status={m.status}>
      <div className="row fa" style={{ fontSize: 12, gap: 6 }}>
        <Sparkles className="i t-accent" />
        <span style={{ color: 'var(--tx)', fontWeight: 600 }}>KAIIDE</span>
        <span>
          · <span className="mono">{modelLabel(m.model)}</span> · {t(m.mode[0]!.toUpperCase() + m.mode.slice(1))}
        </span>
        <div style={{ flex: 1 }} />
        {streaming && (
          <span className="row t-in_progress" style={{ gap: 4 }}>
            <Spinner /> working
          </span>
        )}
        {m.stats?.tokensPerSecond ? <span className="mono">{m.stats.tokensPerSecond.toFixed(1)} tok/s</span> : null}
      </div>
      {m.content && (
        <div className="md">
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: ({ children, href }) => <a href={href} onClick={(e) => { e.preventDefault(); if (href?.startsWith('https://')) void invoke('app:openExternal', { url: href }) }}>{children}</a> }}>
            {m.content}
          </ReactMarkdown>
          {streaming && m.activities.every((a) => a.status !== 'running' && a.status !== 'awaiting_approval') && <span className="caret" />}
        </div>
      )}
      {!m.content && streaming && m.activities.length === 0 && (
        <div className="fa">
          Thinking<span className="caret" />
        </div>
      )}
      {m.activities.length > 0 && <ActivityList activities={m.activities} />}
      {m.changes && m.changes.files.length > 0 && <ChangesCard m={m} />}
      {m.status === 'error' && (
        <div className="pn" style={{ padding: '8px 10px', borderColor: 'var(--r)' }}>
          <div className="t-error" style={{ fontWeight: 500 }}>Something went wrong</div>
          <div className="mu" style={{ fontSize: 12.5, marginTop: 2 }}>{m.error}</div>
          {isLast && !busy && (
            <button className="btn sm" style={{ marginTop: 8 }} onClick={() => void retry()}>
              <RotateCcw className="i" /> {t('Retry')}
            </button>
          )}
        </div>
      )}
      {m.status === 'cancelled' && <div className="fa" style={{ fontSize: 12 }}>{m.error ?? 'Stopped.'}</div>}
      {isPlan && isLast && !busy && (
        <div className="row">
          <button
            className="btn pri sm"
            onClick={() => {
              setMode('build')
              void send('Implement the implementation plan above.', [])
            }}
          >
            <Hammer className="i" /> Build this plan
          </button>
        </div>
      )}
      {m.status === 'complete' && isLast && !busy && !isPlan && (
        <div className="row">
          <button className="btn gh sm" onClick={() => void retry()} title="Generate this answer again">
            <RotateCcw className="i" /> {t('Retry')}
          </button>
        </div>
      )}
    </div>
  )
}

const STATUS_ICON: Record<ToolActivity['status'], React.ReactElement> = {
  pending: <Clock className="i fa" />,
  awaiting_approval: <ShieldQuestion className="i t-attention" />,
  running: <Spinner />,
  done: <Check className="i t-working" />,
  failed: <X className="i t-error" />,
  rejected: <Ban className="i fa" />,
  cancelled: <Ban className="i fa" />
}

const STATUS_TEXT: Record<ToolActivity['status'], string> = {
  pending: 'Queued',
  awaiting_approval: 'Waiting for your approval',
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  rejected: 'Rejected by you',
  cancelled: 'Stopped'
}

function ActivityList({ activities }: { activities: ToolActivity[] }) {
  const dev = useApp((s) => s.settings?.developerMode ?? false)
  return (
    <div className="pn" data-testid="activities">
      <div className="ph" style={{ minHeight: 32 }}>
        <b>Activity</b>
        <span className="fa">{activities.length} {activities.length === 1 ? 'step' : 'steps'}</span>
      </div>
      {activities.map((a) => (
        <ActivityRow key={a.id} a={a} dev={dev} />
      ))}
    </div>
  )
}

function ActivityRow({ a, dev }: { a: ToolActivity; dev: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <div style={{ borderBottom: '1px solid var(--bd)' }} data-testid="activity" data-tool={a.tool} data-status={a.status}>
      <div className="row" style={{ padding: '7px 12px', alignItems: 'flex-start' }}>
        <span style={{ paddingTop: 2 }}>{STATUS_ICON[a.status]}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div>{a.title}</div>
          <div className="fa" style={{ fontSize: 12 }}>
            {STATUS_TEXT[a.status]}
            {a.summary && a.status !== 'done' ? ` · ${a.summary}` : a.summary && a.summary !== a.title ? ` · ${a.summary}` : ''}
          </div>
        </div>
        {dev && (
          <button className="btn gh sm ib" aria-label="Show details" onClick={() => setOpen((o) => !o)}>
            <ChevronRight className="i" style={{ transform: open ? 'rotate(90deg)' : undefined }} />
          </button>
        )}
      </div>
      {dev && open && (
        <div style={{ padding: '0 12px 10px 34px' }}>
          <div className="lbl">Input</div>
          <pre className="mono" style={{ whiteSpace: 'pre-wrap', margin: '4px 0 8px', maxHeight: 200, overflow: 'auto', background: 'var(--bg)', padding: 6, border: '1px solid var(--bd)' }}>{JSON.stringify(a.input, null, 2).slice(0, 5000)}</pre>
          {a.output && (
            <>
              <div className="lbl">Output</div>
              <pre className="mono" style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0', maxHeight: 240, overflow: 'auto', background: 'var(--bg)', padding: 6, border: '1px solid var(--bd)' }}>{a.output.slice(0, 8000)}</pre>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function ChangesCard({ m }: { m: ChatMessage }) {
  const t = useT()
  const projectId = useApp((s) => s.projectId)
  const setSection = useApp((s) => s.setSection)
  const run = useApp((s) => s.run)
  const [confirm, setConfirm] = useState(false)
  const files = m.changes!.files
  const cp = m.changes!.checkpointId
  return (
    <div className="pn" data-testid="changes">
      <div className="ph">
        <b>{t('Changes ready for review')}</b>
        <span className="fa">{files.length} {files.length === 1 ? 'file' : 'files'}</span>
      </div>
      {files.slice(0, 12).map((f) => (
        <div key={f.file} className="li" style={{ padding: '6px 12px' }}>
          <span className={f.kind === 'created' ? 't-working' : f.kind === 'deleted' ? 't-error' : 't-attention'} style={{ width: 10 }}>
            {f.kind === 'created' ? '+' : f.kind === 'deleted' ? '−' : '~'}
          </span>
          <span className="mono" style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>{f.file}</span>
          <span className="mono fa">
            +{f.additions} −{f.deletions}
          </span>
        </div>
      ))}
      <div className="row" style={{ padding: '8px 12px', borderTop: '1px solid var(--bd)' }}>
        {cp ? (
          <button className="btn sm" onClick={() => setConfirm(true)} data-testid="undo-changes">
            <RotateCcw className="i" /> {t('Undo')}
          </button>
        ) : (
          <span className="fa" style={{ fontSize: 12 }}>Undo isn't available: version history is off for this project.</span>
        )}
        <div style={{ flex: 1 }} />
        <button className="btn gh sm" onClick={() => setSection('preview')}>
          <Eye className="i" /> See in preview
        </button>
      </div>
      {confirm && cp && projectId && (
        <Modal
          title="Undo these changes?"
          onClose={() => setConfirm(false)}
          footer={
            <>
              <button className="btn gh" onClick={() => setConfirm(false)}>
                Cancel
              </button>
              <button
                className="btn pri"
                onClick={async () => {
                  setConfirm(false)
                  await run(invoke('git:restore', { projectId, checkpointId: cp }))
                  useApp.getState().toast('Undone. The project is back to how it was before these changes.', 'info')
                }}
                data-testid="confirm-undo"
              >
                Undo these changes
              </button>
            </>
          }
        >
          <p className="mu" style={{ margin: 0 }}>The project files go back to how they were before this request. KAIIDE saves the current state first, so you can bring the changes back from Version history.</p>
        </Modal>
      )}
    </div>
  )
}
