import { Component, useEffect, useRef, useState, type ReactNode, type ErrorInfo } from 'react'
import {
  Activity,
  Boxes,
  Brain,
  Database,
  FlaskConical,
  Globe,
  Image,
  KeyRound,
  LayoutGrid,
  Layers,
  Monitor,
  Package,
  Palette,
  Plug,
  Rocket,
  Server,
  ShieldCheck,
  Braces,
  X,
  type LucideIcon
} from 'lucide-react'
import type { SectionId, StatusTone } from '@shared/types'
import { useApp } from '../store/app'

export const SECTION_ICONS: Record<SectionId, LucideIcon> = {
  overview: LayoutGrid,
  preview: Monitor,
  frontend: Layers,
  backend: Server,
  database: Database,
  api: Braces,
  'design-system': Palette,
  assets: Image,
  auth: KeyRound,
  integrations: Plug,
  security: ShieldCheck,
  testing: FlaskConical,
  deployment: Rocket,
  dependencies: Package,
  memory: Brain
}

export const STATUS_LABEL: Record<StatusTone, string> = {
  working: 'Working',
  attention: 'Needs attention',
  error: 'Error',
  not_configured: 'Not configured',
  in_progress: 'In progress'
}

export function Dot({ tone }: { tone: StatusTone }) {
  return <span className={`dot ${tone}`} aria-hidden />
}

/** Status is always shown with a word, never colour alone. */
export function Status({ tone, label }: { tone: StatusTone; label?: string }) {
  return (
    <span className="row" style={{ gap: 6 }}>
      <Dot tone={tone} />
      <span>{label ?? STATUS_LABEL[tone]}</span>
    </span>
  )
}

export function Logo({ size = 22 }: { size?: number }) {
  return (
    <span style={{ width: size, height: size, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'var(--acb)', borderRadius: 3, flex: 'none' }}>
      <svg viewBox="0 0 24 24" width={size * 0.64} height={size * 0.64} fill="none" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M7 4v16M7 13l9-9M11 10l6 10" />
      </svg>
    </span>
  )
}

export function Spinner() {
  return <span className="spin" role="status" aria-label="Working" />
}

export function Panel({ title, extra, children, className = '', bodyClass = '' }: { title?: ReactNode; extra?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={`pn ${className}`}>
      {title !== undefined && (
        <div className="ph">
          {title}
          <div style={{ flex: 1 }} />
          {extra}
        </div>
      )}
      <div className={bodyClass}>{children}</div>
    </section>
  )
}

export function Empty({ icon: Icon = Activity, title, children }: { icon?: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 32, textAlign: 'center' }} className="mu">
      <Icon className="i" style={{ width: 20, height: 20 }} />
      <div style={{ color: 'var(--tx)', fontWeight: 600 }}>{title}</div>
      {children && <div style={{ maxWidth: 420, fontSize: 12.5 }}>{children}</div>}
    </div>
  )
}

/** Feature that belongs to a later roadmap phase. Never pretends to work. */
export function NotImplemented({ title, phase, children }: { title: string; phase: number; children?: ReactNode }) {
  return (
    <Empty icon={Boxes} title={`${title} is coming in a later version`}>
      <span className="chip sim" style={{ marginBottom: 6 }} title={`Roadmap phase ${phase}`}>Not available yet</span>
      <div>{children}</div>
    </Empty>
  )
}

export function Modal({ title, onClose, children, footer, width }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number }) {
  const push = useApp((s) => s.pushOverlay)
  const pop = useApp((s) => s.popOverlay)
  useEffect(() => {
    push()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      pop()
      window.removeEventListener('keydown', onKey)
    }
  }, [push, pop, onClose])
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" style={width ? { width: `min(${width}px, calc(100vw - 40px))` } : undefined}>
        <div className="ph" style={{ height: 44 }}>
          <b>{title}</b>
          <div style={{ flex: 1 }} />
          <button className="btn gh ib sm" aria-label="Close" onClick={onClose}>
            <X className="i" />
          </button>
        </div>
        <div style={{ padding: 16, overflow: 'auto', flex: 1 }}>{children}</div>
        {footer && <div className="row" style={{ padding: '10px 16px', borderTop: '1px solid var(--bd)', justifyContent: 'flex-end' }}>{footer}</div>}
      </div>
    </div>
  )
}

/** Dropdown. While open it counts as an overlay so the native preview view steps aside. */
export function Menu({ trigger, children, align = 'start', width }: { trigger: (open: () => void, isOpen: boolean) => ReactNode; children: (close: () => void) => ReactNode; align?: 'start' | 'end'; width?: number }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const push = useApp((s) => s.pushOverlay)
  const pop = useApp((s) => s.popOverlay)
  useEffect(() => {
    if (!open) return
    push()
    const onDown = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      pop()
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, push, pop])
  return (
    <div ref={ref} style={{ position: 'relative', display: 'inline-flex' }}>
      {trigger(() => setOpen((o) => !o), open)}
      {open && (
        <div className="menu" style={{ top: '100%', marginTop: 4, [align === 'end' ? 'insetInlineEnd' : 'insetInlineStart']: 0, ...(width ? { width } : {}) }}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}

interface EBState {
  error: Error | null
}

export class ErrorBoundary extends Component<{ children: ReactNode; label: string }, EBState> {
  override state: EBState = { error: null }

  static getDerivedStateFromError(error: Error): EBState {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[ui] ${this.props.label} crashed`, error, info.componentStack)
  }

  override render(): ReactNode {
    if (this.state.error) {
      return (
        <div style={{ padding: 16 }}>
          <div className="pn" style={{ padding: 12 }}>
            <div className="row t-error" style={{ fontWeight: 600 }}>
              {this.props.label} stopped working
            </div>
            <div className="mono fa" style={{ marginTop: 6, whiteSpace: 'pre-wrap' }}>{this.state.error.message}</div>
            <button className="btn sm" style={{ marginTop: 10 }} onClick={() => this.setState({ error: null })}>
              Try again
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts)
  return (
    <div style={{ position: 'fixed', bottom: 16, insetInlineEnd: 16, display: 'flex', flexDirection: 'column', gap: 8, zIndex: 60, maxWidth: 420 }} aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="pn" style={{ padding: '8px 12px', borderColor: t.tone === 'error' ? 'var(--r)' : 'var(--bd2)', boxShadow: '0 8px 24px rgba(0,0,0,.3)' }}>
          <span className={t.tone === 'error' ? 't-error' : ''}>{t.text}</span>
        </div>
      ))}
    </div>
  )
}

export function Globe14() {
  return <Globe className="i" />
}
