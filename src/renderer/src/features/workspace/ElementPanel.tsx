import { MousePointer2, X, Check, Sparkles } from 'lucide-react'
import { useApp } from '../../store/app'
import { useT } from '../../lib/i18n'

const QUICK = ['Make it smaller', 'Make it larger', 'Change the colour to dark blue', 'Improve it for mobile', 'Improve contrast and accessibility']

const STYLE_ROWS: [string, string][] = [
  ['font-size', 'Font size'],
  ['font-weight', 'Weight'],
  ['font-family', 'Font'],
  ['color', 'Text'],
  ['background-color', 'Fill'],
  ['padding', 'Padding'],
  ['margin', 'Margin'],
  ['border-radius', 'Radius'],
  ['border', 'Border'],
  ['display', 'Display'],
  ['gap', 'Gap']
]

function Swatch({ value }: { value: string }) {
  if (!/^(rgb|#|hsl)/.test(value)) return null
  return <span style={{ width: 10, height: 10, display: 'inline-block', background: value, border: '1px solid var(--bd2)', flex: 'none' }} />
}

export function ElementPanel() {
  const t = useT()
  const el = useApp((s) => s.element)
  const tags = useApp((s) => s.contextTags)
  const removeContext = useApp((s) => s.removeContext)
  const addContext = useApp((s) => s.addContext)
  const setDraft = useApp((s) => s.setDraft)
  const setMode = useApp((s) => s.setMode)
  if (!el) return null
  const attached = tags.some((x) => x.kind === 'element' && x.id === el.selector)
  const name = el.component?.name ?? `${el.tag}${el.id ? '#' + el.id : el.classes[0] ? '.' + el.classes[0] : ''}`
  return (
    <aside style={{ width: 250, borderInlineStart: '1px solid var(--bd)', background: 'var(--s1)', overflow: 'auto', flex: 'none' }} data-testid="element-panel">
      <div className="ph" style={{ minHeight: 38 }}>
        <MousePointer2 className="i t-accent" />
        <b>{t('Selected element')}</b>
        <div style={{ flex: 1 }} />
        <button className="btn gh sm ib" aria-label="Clear selection" onClick={() => {
          removeContext('element', el.selector)
          useApp.setState({ element: null })
        }}>
          <X className="i" />
        </button>
      </div>
      <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--bd)' }}>
        <div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{el.text ? el.text.slice(0, 60) : name}</div>
        <div className="fa" style={{ fontSize: 12 }}>
          &lt;{el.tag}&gt; · {name}
        </div>
        <div className="mono fa" style={{ fontSize: 11, marginTop: 4, overflowWrap: 'anywhere' }}>{el.selector}</div>
        <div className="mono fa" style={{ fontSize: 11 }}>Page {el.route}</div>
      </div>
      <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--bd)', display: 'grid', gridTemplateColumns: '80px 1fr', gap: '4px 8px', fontSize: 12 }}>
        <span className="fa">Size</span>
        <span className="mono">
          {Math.round(el.rect.width)} × {Math.round(el.rect.height)} px
        </span>
        {STYLE_ROWS.filter(([k]) => el.styles[k]).map(([k, label]) => (
          <span key={k} style={{ display: 'contents' }}>
            <span className="fa">{label}</span>
            <span className="mono row" style={{ gap: 4, overflow: 'hidden' }} title={el.styles[k]}>
              <Swatch value={el.styles[k]!} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{el.styles[k]}</span>
            </span>
          </span>
        ))}
        <span className="fa">Role</span>
        <span>{el.accessibility.role ?? '–'}</span>
        <span className="fa">Name</span>
        <span style={{ overflowWrap: 'anywhere' }}>{el.accessibility.name ?? <span className="t-attention">none</span>}</span>
      </div>
      <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--bd)', fontSize: 12 }}>
        <div className="lbl" style={{ marginBottom: 4 }}>Source</div>
        {el.component ? (
          <div>
            {el.component.framework} component <b>{el.component.name}</b>
            {el.component.file && <div className="mono fa" style={{ overflowWrap: 'anywhere' }}>{el.component.file}</div>}
            <div className="fa" style={{ fontSize: 11 }}>From framework dev metadata</div>
          </div>
        ) : (
          <div className="fa">Component not detectable for this page.</div>
        )}
        {el.sourceCandidates.length > 0 && (
          <div style={{ marginTop: 6 }}>
            {el.sourceCandidates.map((c) => (
              <div key={c.file} className="mono" style={{ overflowWrap: 'anywhere' }} title={c.reason}>
                {c.file}:{c.line}
              </div>
            ))}
            <div className="fa" style={{ fontSize: 11 }}>Text matches, not a verified mapping</div>
          </div>
        )}
      </div>
      <div style={{ padding: '8px 12px' }}>
        {attached ? (
          <div className="row t-working" style={{ fontSize: 12, marginBottom: 8 }}>
            <Check className="i" /> {t('Attached to the conversation')}
          </div>
        ) : (
          <button className="btn sm" style={{ marginBottom: 8 }} onClick={() => addContext({ kind: 'element', id: el.selector, label: name, element: el })}>
            Attach to the conversation
          </button>
        )}
        <div className="lbl" style={{ marginBottom: 6 }}>Quick requests</div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 4 }}>
          {QUICK.map((q) => (
            <button
              key={q}
              className="chip"
              style={{ cursor: 'pointer' }}
              onClick={() => {
                if (!attached) addContext({ kind: 'element', id: el.selector, label: name, element: el })
                setMode('build')
                setDraft(q)
              }}
            >
              {q}
            </button>
          ))}
        </div>
        <button
          className="btn pri sm"
          style={{ marginTop: 10 }}
          onClick={() => {
            if (!attached) addContext({ kind: 'element', id: el.selector, label: name, element: el })
            setMode('build')
            setDraft('Improve this element: ')
          }}
        >
          <Sparkles className="i" /> Improve with AI
        </button>
      </div>
    </aside>
  )
}
