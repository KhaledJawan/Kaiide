import { useEffect, useMemo, useRef, useState } from 'react'
import { History, Plus, Sparkles, Trash2, Paperclip, Camera, Square, ArrowUp, X, Image as ImageIcon, FileText } from 'lucide-react'
import type { AgentMode, Attachment, ChatMessage } from '@shared/types'
import { useApp } from '../../store/app'
import { invoke } from '../../lib/api'
import { ago } from '../../lib/format'
import { useT } from '../../lib/i18n'
import { Menu, SECTION_ICONS } from '../../components/ui'
import { ModelPicker } from '../../components/Header'
import { MessageView } from './MessageView'
import { ApprovalCard } from './ApprovalCard'
import { AiSetupCard } from '../../components/AiSetup'

const MODE_TIP: Record<AgentMode, string> = {
  ask: 'Ask questions about your project. Nothing is changed.',
  plan: 'Get a step-by-step plan first. Nothing is changed.',
  build: 'The AI changes your project. You approve every change before it happens.',
  review: 'Find problems and suggest improvements. Nothing is changed.'
}

const MODE_HINT: Record<AgentMode, string> = {
  ask: 'Discuss and understand without changing files',
  plan: 'Analyse and prepare an implementation plan',
  build: 'Implements changes; you approve each one',
  review: 'Analyse and improve project quality'
}

export function AssistantPanel() {
  const t = useT()
  const conversations = useApp((s) => s.conversations)
  const conversationId = useApp((s) => s.conversationId)
  const messages = useApp((s) => (s.conversationId ? s.messages[s.conversationId] : undefined))
  const busy = useApp((s) => (s.conversationId ? Boolean(s.busy[s.conversationId]) : false))
  const allApprovals = useApp((s) => s.approvals)
  const approvals = useMemo(() => allApprovals.filter((a) => a.conversationId === conversationId), [allApprovals, conversationId])
  const mode = useApp((s) => s.mode)
  const setMode = useApp((s) => s.setMode)
  const selectConversation = useApp((s) => s.selectConversation)
  const newConversation = useApp((s) => s.newConversation)
  const run = useApp((s) => s.run)
  const scroller = useRef<HTMLDivElement>(null)
  const current = conversations.find((c) => c.id === conversationId)

  const list = messages ?? []
  const lastLen = list.length ? (list[list.length - 1]!.content.length + list[list.length - 1]!.activities.length * 1000) : 0
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160
    if (nearBottom) el.scrollTop = el.scrollHeight
  }, [list.length, lastLen, approvals.length])
  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [conversationId])

  return (
    <>
      <div className="ph" style={{ height: 40, flexWrap: 'nowrap' }}>
        <Sparkles className="i t-accent" />
        <b>{t('Assistant')}</b>
        <span className="fa" style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>· {current?.title ?? ''}</span>
        <div style={{ flex: 1 }} />
        <Menu
          align="end"
          width={320}
          trigger={(toggle) => (
            <button className="btn gh ib" aria-label="Conversation history" title="Conversation history" onClick={toggle}>
              <History className="i" />
            </button>
          )}
        >
          {(close) => (
            <>
              {conversations.map((c) => (
                <div key={c.id} className="row" style={{ gap: 0 }}>
                  <button
                    onClick={() => {
                      void selectConversation(c.id)
                      close()
                    }}
                    style={{ flex: 1, minWidth: 0 }}
                  >
                    <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: c.id === conversationId ? 600 : 400 }}>{c.title}</span>
                    <span className="fa" style={{ fontSize: 11 }}>{ago(c.updatedAt)}</span>
                  </button>
                  <button
                    style={{ width: 28, justifyContent: 'center', padding: 0 }}
                    aria-label={`Delete ${c.title}`}
                    onClick={async () => {
                      await run(invoke('conversations:delete', { id: c.id }))
                      const rest = conversations.filter((x) => x.id !== c.id)
                      useApp.setState({ conversations: rest })
                      if (c.id === conversationId) {
                        if (rest[0]) void selectConversation(rest[0].id)
                        else void newConversation()
                      }
                    }}
                  >
                    <Trash2 className="i fa" />
                  </button>
                </div>
              ))}
            </>
          )}
        </Menu>
        <button className="btn gh ib" aria-label={t('New conversation')} title={t('New conversation')} onClick={() => void newConversation()}>
          <Plus className="i" />
        </button>
      </div>
      <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--bd)', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div className="seg" role="tablist" aria-label="Interaction mode">
          {(['ask', 'plan', 'build', 'review'] as const).map((m) => (
            <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)} title={MODE_TIP[m]}>
              {t(m[0]!.toUpperCase() + m.slice(1))}
            </button>
          ))}
        </div>
        <span className="fa" style={{ fontSize: 12 }}>{t(MODE_HINT[mode])}</span>
      </div>
      <div ref={scroller} style={{ flex: 1, minHeight: 0, overflow: 'auto' }} data-testid="messages">
        <div style={{ padding: '14px 14px 10px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {list.length === 0 && <Welcome />}
          {list.map((m, i) => (
            <MessageView key={m.id} message={m} isLast={i === list.length - 1} busy={busy} />
          ))}
          {approvals.map((a) => (
            <ApprovalCard key={a.id} request={a} />
          ))}
        </div>
      </div>
      <Composer busy={busy} />
    </>
  )
}

function Welcome() {
  const analysis = useApp((s) => s.analysis)
  const setDraft = useApp((s) => s.setDraft)
  const isEmpty = analysis ? analysis.fileCount <= 2 : false
  const ideas = isEmpty
    ? ['Create a one-page website for my business with a hero, services and contact section', 'Build a personal portfolio site with a projects gallery']
    : ['Explain how this project is structured', 'What is missing before I can launch?', 'Start the live preview']
  return (
    <div className="mu" style={{ padding: '24px 6px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <AiSetupCard compact />
      <div style={{ color: 'var(--tx)', fontWeight: 600 }}>What do you want to build?</div>
      <div style={{ fontSize: 12.5 }}>Describe the result you want. KAIIDE works on the real project files, asks before it changes anything, and shows the running product on the right.</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
        {ideas.map((i) => (
          <button key={i} className="btn" style={{ justifyContent: 'flex-start', height: 'auto', padding: '6px 10px', whiteSpace: 'normal', textAlign: 'start' }} onClick={() => setDraft(i)}>
            <Sparkles className="i t-accent" /> {i}
          </button>
        ))}
      </div>
    </div>
  )
}

function Composer({ busy }: { busy: boolean }) {
  const t = useT()
  const tags = useApp((s) => s.contextTags)
  const removeContext = useApp((s) => s.removeContext)
  const addContext = useApp((s) => s.addContext)
  const analysis = useApp((s) => s.analysis)
  const draft = useApp((s) => s.draft)
  const setDraft = useApp((s) => s.setDraft)
  const send = useApp((s) => s.send)
  const stop = useApp((s) => s.stop)
  const run = useApp((s) => s.run)
  const preview = useApp((s) => s.preview)
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const ref = useRef<HTMLTextAreaElement>(null)
  const sections = useMemo(() => analysis?.sections.filter((s) => s.implemented && s.id !== 'preview') ?? [], [analysis])

  useEffect(() => {
    if (draft) ref.current?.focus()
  }, [draft])

  const submit = async (): Promise<void> => {
    const text = draft.trim()
    if (!text || busy) return
    setDraft('')
    const att = attachments
    setAttachments([])
    await send(text, att)
  }

  const attachScreenshot = async (): Promise<void> => {
    const shot = await run(invoke('preview:screenshot'))
    if (!shot) return
    setAttachments((a) => [...a, { name: `preview-${new Date().toLocaleTimeString()}.png`, mime: 'image/png', data: shot.dataUrl.replace(/^data:image\/png;base64,/, ''), kind: 'image' }])
  }

  return (
    <div style={{ padding: '8px 12px 12px', borderTop: '1px solid var(--bd)', flex: 'none' }}>
      <div className="row" style={{ flexWrap: 'wrap', gap: 4, marginBottom: 6 }} data-testid="context-tags">
        {tags.map((tag) => (
          <span key={`${tag.kind}:${tag.id}`} className="chip" title={tag.kind === 'element' ? tag.element?.selector : tag.label}>
            <span style={{ textTransform: 'capitalize' }}>{tag.kind}</span>
            <b style={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis' }}>{tag.label}</b>
            <button aria-label={`Remove ${tag.label}`} onClick={() => removeContext(tag.kind, tag.id)} style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', padding: 0, display: 'inline-flex' }}>
              <X className="i" style={{ width: 11, height: 11 }} />
            </button>
          </span>
        ))}
        {attachments.map((a, i) => (
          <span key={i} className="chip">
            {a.kind === 'image' ? <ImageIcon className="i" style={{ width: 11 }} /> : <FileText className="i" style={{ width: 11 }} />}
            <b>{a.name}</b>
            <button aria-label={`Remove ${a.name}`} onClick={() => setAttachments((x) => x.filter((_, j) => j !== i))} style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', padding: 0, display: 'inline-flex' }}>
              <X className="i" style={{ width: 11, height: 11 }} />
            </button>
          </span>
        ))}
        <Menu
          trigger={(toggle) => (
            <button className="chip sim" style={{ cursor: 'pointer' }} onClick={toggle} title="Tell the AI which part of the project you mean, so it focuses there">
              <Plus className="i" style={{ width: 11 }} /> {t('Context')}
            </button>
          )}
        >
          {(close) => (
            <>
              <div className="fa" style={{ padding: '4px 8px 6px', fontSize: 12 }}>Focus the AI on a part of the project. You can also click an element in Live Preview.</div>
              {sections.length === 0 && <div className="fa" style={{ padding: 8 }}>No parts recognised yet</div>}
              {sections.map((s) => {
                const Icon = SECTION_ICONS[s.id]
                return (
                  <button
                    key={s.id}
                    onClick={() => {
                      addContext({ kind: 'section', id: s.id, label: s.label })
                      close()
                    }}
                  >
                    <Icon className="i" /> {s.label}
                  </button>
                )
              })}
            </>
          )}
        </Menu>
      </div>
      <div className="pn" style={{ padding: '8px 10px', background: 'var(--bg)' }}>
        <textarea
          ref={ref}
          className="ta"
          rows={3}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={t('Describe a change, or select an element in the preview…')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void submit()
            }
          }}
          data-testid="composer"
        />
        <div className="row" style={{ gap: 4 }}>
          <button
            className="btn gh sm ib"
            aria-label="Attach files"
            title="Attach images or text files"
            onClick={async () => {
              const files = await run(invoke('app:pickFiles'))
              if (files?.length) setAttachments((a) => [...a, ...files].slice(0, 10))
            }}
          >
            <Paperclip className="i" />
          </button>
          <button className="btn gh sm ib" aria-label="Attach a screenshot of the preview" title="Attach a screenshot of the preview" disabled={!preview.url} onClick={() => void attachScreenshot()}>
            <Camera className="i" />
          </button>
          <div style={{ flex: 1 }} />
          <ModelPicker compact />
          {busy ? (
            <button className="btn sm" onClick={() => void stop()} data-testid="stop">
              <Square className="i" /> {t('Stop')}
            </button>
          ) : (
            <button className="btn pri sm ib" aria-label={t('Send')} disabled={!draft.trim()} onClick={() => void submit()} data-testid="send">
              <ArrowUp className="i" />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export type { ChatMessage }
