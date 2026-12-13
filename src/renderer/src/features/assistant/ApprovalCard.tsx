import { useState } from 'react'
import { Check, X, ShieldAlert, ShieldQuestion } from 'lucide-react'
import type { ApprovalRequest } from '@shared/types'
import { useApp } from '../../store/app'
import { useT } from '../../lib/i18n'

const LEVEL: Record<ApprovalRequest['permission'], string> = {
  read: 'Look at the project',
  edit: 'Change files',
  command: 'Run commands',
  network: 'Use the internet',
  browser: 'Control a browser',
  database: 'Change databases',
  external: 'Act outside your computer'
}

export function ApprovalCard({ request: r }: { request: ApprovalRequest }) {
  const t = useT()
  const approve = useApp((s) => s.approve)
  const dev = useApp((s) => s.settings?.developerMode ?? false)
  const [showPreview, setShowPreview] = useState(r.permission === 'command')
  return (
    <div className="pn" style={{ borderColor: r.destructive ? 'var(--r)' : 'var(--y)' }} data-testid="approval">
      <div className="ph">
        {r.destructive ? <ShieldAlert className="i t-error" /> : <ShieldQuestion className="i t-attention" />}
        <b>Approval needed</b>
        <span className="chip">{LEVEL[r.permission]}</span>
      </div>
      <div style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ fontWeight: 500 }}>{r.title}</div>
        {r.detail && <div className="fa" style={{ fontSize: 12 }}>{r.detail}</div>}
        {r.preview && (dev || showPreview) && (
          <pre className="mono" style={{ whiteSpace: 'pre-wrap', margin: 0, maxHeight: 220, overflow: 'auto', background: 'var(--bg)', border: '1px solid var(--bd)', padding: 8 }}>
            {r.preview.split('\n').map((line, i) => (
              <div key={i} className={line.startsWith('+') && !line.startsWith('+++') ? 't-working' : line.startsWith('-') && !line.startsWith('---') ? 't-error' : line.startsWith('@@') ? 'fa' : ''}>
                {line || ' '}
              </div>
            ))}
          </pre>
        )}
        {r.preview && !dev && !showPreview && (
          <button className="btn gh sm" style={{ alignSelf: 'flex-start' }} onClick={() => setShowPreview(true)}>
            Show the exact change
          </button>
        )}
      </div>
      <div className="row" style={{ padding: '8px 12px', borderTop: '1px solid var(--bd)', flexWrap: 'wrap' }}>
        <button className="btn pri sm" onClick={() => void approve(r.id, true, false)} data-testid="approve">
          <Check className="i" /> {t('Approve')}
        </button>
        {!r.destructive && (
          <button className="btn sm" onClick={() => void approve(r.id, true, true)} data-testid="approve-session" title="Approve this and the same kind of action for the rest of this conversation. Deleting files still asks every time.">
            <Check className="i" /> Allow for this chat
          </button>
        )}
        <button className="btn sm" onClick={() => void approve(r.id, false, false)} data-testid="reject">
          <X className="i" /> {t('Reject')}
        </button>
      </div>
    </div>
  )
}
