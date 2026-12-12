import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, RotateCw, Globe, Monitor, Tablet, Smartphone, MousePointer2, Camera, Bug, Maximize2, Minimize2, Play, Download, WifiOff, AlertTriangle, ListTree, ChevronDown, Terminal, X, Sparkles } from 'lucide-react'
import type { RuntimeProcess } from '@shared/types'
import { useApp } from '../../store/app'
import { invoke } from '../../lib/api'
import { useT } from '../../lib/i18n'
import { Menu, Spinner } from '../../components/ui'
import { ElementPanel } from './ElementPanel'

type Preset = 'desktop' | 'tablet' | 'mobile' | 'custom'
const PRESETS: Record<Exclude<Preset, 'custom'>, { w: number; h: number }> = {
  desktop: { w: 1280, h: 800 },
  tablet: { w: 820, h: 1180 },
  mobile: { w: 390, h: 844 }
}

export function PreviewSection({ dragging }: { dragging: boolean }) {
  const t = useT()
  const projectId = useApp((s) => s.projectId)
  const analysis = useApp((s) => s.analysis)
  const processes = useApp((s) => s.processes)
  const preview = useApp((s) => s.preview)
  const overlays = useApp((s) => s.overlays)
  const element = useApp((s) => s.element)
  const run = useApp((s) => s.run)
  const [preset, setPreset] = useState<Preset>('desktop')
  const [custom, setCustom] = useState({ w: 1024, h: 768 })
  const [full, setFull] = useState(false)
  const [urlInput, setUrlInput] = useState('')
  const [drawer, setDrawer] = useState<'console' | 'logs' | null>(null)
  const [installing, setInstalling] = useState(false)
  const area = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const [areaSize, setAreaSize] = useState({ w: 0, h: 0 })

  const server: RuntimeProcess | undefined = [...processes].reverse().find((p) => p.kind !== 'command')
  const running = server?.status === 'running' && server.url
  const showView = Boolean(running) && overlays === 0 && !dragging

  // Navigate to the server when it becomes available (or its URL changes).
  const lastServerUrl = useRef<string | null>(null)
  useEffect(() => {
    if (running && server?.url && lastServerUrl.current !== server.url) {
      lastServerUrl.current = server.url
      if (!preview.url || !preview.url.startsWith(server.url.replace(/\/$/, ''))) void invoke('preview:navigate', { url: server.url })
    }
    if (!running) lastServerUrl.current = null
  }, [running, server?.url, preview.url])

  useEffect(() => {
    if (preview.url) setUrlInput(preview.url)
  }, [preview.url])

  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    const ro = new ResizeObserver(() => setAreaSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const vp = preset === 'custom' ? custom : preset === 'desktop' ? { w: areaSize.w, h: areaSize.h } : PRESETS[preset]
  const scale = preset === 'desktop' ? 1 : Math.min(1, (areaSize.w - 24) / vp.w)
  const frameW = Math.max(0, Math.floor(preset === 'desktop' ? areaSize.w : vp.w * scale))
  const frameH = Math.max(0, Math.floor(preset === 'desktop' ? areaSize.h : Math.min(areaSize.h - 24, vp.h * scale)))

  // Keep the native WebContentsView glued to the frame element.
  useEffect(() => {
    let raf = 0
    const send = (): void => {
      const el = frame.current
      if (!showView || !el) {
        void invoke('preview:setBounds', { bounds: null, viewport: { preset: 'desktop', width: 1280, height: 800 } })
        return
      }
      const r = el.getBoundingClientRect()
      void invoke('preview:setBounds', {
        bounds: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
        viewport: { preset, width: Math.max(200, Math.round(preset === 'desktop' ? r.width : vp.w)), height: Math.max(200, Math.round(preset === 'desktop' ? r.height : vp.h)) }
      })
    }
    raf = requestAnimationFrame(send)
    const onResize = (): void => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(send)
    }
    window.addEventListener('resize', onResize)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', onResize)
    }
  }, [showView, frameW, frameH, preset, vp.w, vp.h, full, element, drawer])

  // Hide the view when leaving the section.
  useEffect(() => () => void invoke('preview:setBounds', { bounds: null, viewport: { preset: 'desktop', width: 1280, height: 800 } }), [])

  useEffect(() => {
    if (!full) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setFull(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [full])

  if (!projectId) return null
  const dev = analysis?.devCommand
  const pages = analysis?.routes.filter((r) => r.kind !== 'api' && !r.path.includes('[') && !r.path.includes(':')) ?? []

  const start = async (): Promise<void> => {
    await run(invoke('runtime:start', { projectId }))
  }
  const install = async (): Promise<void> => {
    setInstalling(true)
    const ok = await run(invoke('runtime:install', { projectId }))
    setInstalling(false)
    if (ok) await start()
  }

  const container: React.CSSProperties = full ? { position: 'fixed', inset: 0, zIndex: 30, background: 'var(--bg)', display: 'flex', flexDirection: 'column' } : { flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }

  return (
    <div style={container}>
      <div className="row" style={{ padding: '6px 10px', borderBottom: '1px solid var(--bd)', background: 'var(--s1)', gap: 4, flexWrap: 'wrap' }}>
        <button className="btn gh ib" aria-label="Back" disabled={!preview.canGoBack} onClick={() => void invoke('preview:back')}>
          <ArrowLeft className="i flip-rtl" />
        </button>
        <button className="btn gh ib" aria-label="Forward" disabled={!preview.canGoForward} onClick={() => void invoke('preview:forward')}>
          <ArrowRight className="i flip-rtl" />
        </button>
        <button className="btn gh ib" aria-label="Refresh" disabled={!running} onClick={() => void invoke('preview:reload')}>
          {preview.loading ? <Spinner /> : <RotateCw className="i" />}
        </button>
        <form
          className="field"
          style={{ flex: 1, minWidth: 180 }}
          onSubmit={(e) => {
            e.preventDefault()
            if (urlInput.trim()) void run(invoke('preview:navigate', { url: urlInput.trim() }))
          }}
        >
          <Globe className="i fa" />
          <input value={urlInput} onChange={(e) => setUrlInput(e.target.value)} placeholder="localhost URL" className="mono" disabled={!running} data-testid="preview-url" />
        </form>
        {pages.length > 0 && (
          <Menu
            align="end"
            width={260}
            trigger={(toggle) => (
              <button className="btn gh" onClick={toggle} disabled={!running}>
                <ListTree className="i" /> Pages · {pages.length}
                <ChevronDown className="i" />
              </button>
            )}
          >
            {(close) =>
              pages.slice(0, 50).map((r) => (
                <button
                  key={r.path + r.file}
                  onClick={() => {
                    close()
                    if (server?.url) void invoke('preview:navigate', { url: server.url.replace(/\/$/, '') + (r.path.startsWith('/') ? r.path : '/' + r.path) })
                  }}
                >
                  <span className="mono" style={{ flex: 1 }}>{r.path || '/'}</span>
                  <span className="fa" style={{ fontSize: 11 }}>{r.file.split('/').pop()}</span>
                </button>
              ))
            }
          </Menu>
        )}
        <div className="sep" />
        <div className="seg" aria-label="Viewport">
          {(
            [
              ['desktop', Monitor],
              ['tablet', Tablet],
              ['mobile', Smartphone]
            ] as const
          ).map(([p, Icon]) => (
            <button key={p} className={preset === p ? 'on' : ''} aria-label={p} title={p === 'desktop' ? 'Desktop (fill)' : `${p} ${PRESETS[p].w}×${PRESETS[p].h}`} onClick={() => setPreset(p)}>
              <Icon className="i" />
            </button>
          ))}
          <button className={preset === 'custom' ? 'on' : ''} onClick={() => setPreset('custom')} title="Custom size">
            Custom
          </button>
        </div>
        {preset === 'custom' && (
          <span className="row mono" style={{ gap: 2 }}>
            <input className="field mono" style={{ width: 64 }} type="number" min={200} max={3840} value={custom.w} onChange={(e) => setCustom({ ...custom, w: Math.max(200, Number(e.target.value) || 200) })} aria-label="Width" />×
            <input className="field mono" style={{ width: 64 }} type="number" min={200} max={2160} value={custom.h} onChange={(e) => setCustom({ ...custom, h: Math.max(200, Number(e.target.value) || 200) })} aria-label="Height" />
          </span>
        )}
        <span className="mono fa" style={{ fontSize: 11.5, paddingInline: 4 }}>
          {Math.round(preset === 'desktop' ? frameW : vp.w)} × {Math.round(preset === 'desktop' ? frameH : vp.h)}
          {scale < 1 ? ` · ${Math.round(scale * 100)}%` : ''}
        </span>
        <div className="sep" />
        <button className={`btn ib ${preview.inspecting ? 'on' : 'gh'}`} aria-pressed={preview.inspecting} aria-label={t('Select element')} title={`${t('Select element')} (Esc to stop)`} disabled={!running} onClick={() => void invoke('preview:inspect', { enabled: !preview.inspecting })} data-testid="inspect-toggle">
          <MousePointer2 className="i" />
        </button>
        <button
          className="btn gh ib"
          aria-label="Screenshot"
          title="Save a screenshot"
          disabled={!running}
          onClick={async () => {
            const shot = await run(invoke('preview:screenshot'))
            if (shot) useApp.getState().toast(`Screenshot saved to ${shot.path}`, 'info')
          }}
        >
          <Camera className="i" />
        </button>
        <button className="btn gh ib" aria-label="Developer tools" title="Open browser developer tools" disabled={!running} onClick={() => void invoke('preview:devtools')}>
          <Bug className="i" />
        </button>
        <button className="btn gh ib" aria-label={full ? 'Exit fullscreen' : 'Fullscreen'} title={full ? 'Exit fullscreen (Esc)' : 'Fullscreen'} onClick={() => setFull((f) => !f)}>
          {full ? <Minimize2 className="i" /> : <Maximize2 className="i" />}
        </button>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <div ref={area} style={{ flex: 1, minWidth: 0, position: 'relative', display: 'flex', alignItems: preset === 'desktop' ? 'stretch' : 'flex-start', justifyContent: 'center', padding: preset === 'desktop' ? 0 : 12, overflow: 'hidden', background: preset === 'desktop' ? 'var(--bg)' : 'var(--s2)' }}>
          {running ? (
            <div ref={frame} data-testid="preview-frame" style={{ width: frameW, height: frameH, background: '#fff', boxShadow: preset === 'desktop' ? undefined : '0 0 0 1px var(--bd2)', position: 'relative' }}>
              {!showView && (
                <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--s2)' }} className="fa">
                  Preview hidden while a dialog is open
                </div>
              )}
            </div>
          ) : (
            <OfflineState server={server} dev={dev ?? null} onStart={start} onInstall={install} installing={installing} />
          )}
        </div>
        {element && running && <ElementPanel />}
      </div>

      {drawer && (
        <Drawer kind={drawer} server={server} onClose={() => setDrawer(null)} />
      )}
      <div className="row" style={{ padding: '4px 10px', borderTop: '1px solid var(--bd)', background: 'var(--s1)', fontSize: 12, gap: 10 }}>
        {running ? (
          <span className="row" style={{ gap: 6 }}>
            <span className="dot working" /> {server?.kind === 'static-server' ? 'Static server · reloads when files change' : `${server?.label} · hot reload handled by the dev server`}
          </span>
        ) : (
          <span className="row fa" style={{ gap: 6 }}>
            <span className="dot not_configured" /> {t('Not running')}
          </span>
        )}
        {preview.error && <span className="t-error" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{preview.error}</span>}
        <div style={{ flex: 1 }} />
        <ConsoleBadge onClick={() => setDrawer(drawer === 'console' ? null : 'console')} />
        <button className="btn gh sm" onClick={() => setDrawer(drawer === 'logs' ? null : 'logs')} disabled={!server}>
          <Terminal className="i" /> {t('Logs')}
        </button>
        <span className="chip" title="This is the real running product">
          <span className="dot working" /> LIVE
        </span>
      </div>
    </div>
  )
}

function ConsoleBadge({ onClick }: { onClick: () => void }) {
  const t = useT()
  const entries = useApp((s) => s.console)
  const errors = entries.filter((e) => e.level === 'error').length
  const warnings = entries.filter((e) => e.level === 'warning').length
  return (
    <button className="btn gh sm" onClick={onClick} data-testid="console-toggle">
      <Bug className="i" /> {t('Console')}
      {errors > 0 && <span className="t-error">{errors}</span>}
      {warnings > 0 && <span className="t-attention">{warnings}</span>}
    </button>
  )
}

function Drawer({ kind, server, onClose }: { kind: 'console' | 'logs'; server: RuntimeProcess | undefined; onClose: () => void }) {
  const entries = useApp((s) => s.console)
  const logsMap = useApp((s) => s.logs)
  const setDraft = useApp((s) => s.setDraft)
  const setMode = useApp((s) => s.setMode)
  const [loaded, setLoaded] = useState<{ text: string; stream: string }[]>([])
  useEffect(() => {
    if (kind === 'logs' && server) void invoke('runtime:logs', { processId: server.id, limit: 500 }).then((l) => setLoaded(l))
  }, [kind, server])
  const live = server ? logsMap[server.id] ?? [] : []
  const lines = kind === 'logs' ? (live.length >= loaded.length ? live : loaded) : []
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [lines.length, entries.length])
  const errors = entries.filter((e) => e.level === 'error')
  return (
    <div style={{ height: 200, borderTop: '1px solid var(--bd)', background: 'var(--s1)', display: 'flex', flexDirection: 'column' }}>
      <div className="ph" style={{ minHeight: 30 }}>
        <b>{kind === 'console' ? 'Browser console' : `Logs · ${server?.label ?? ''}`}</b>
        <div style={{ flex: 1 }} />
        {kind === 'console' && errors.length > 0 && (
          <button
            className="btn sm"
            onClick={() => {
              setMode('build')
              setDraft(`Fix these browser console errors:\n${errors.slice(-5).map((e) => `- ${e.message} (${e.source}:${e.line})`).join('\n')}`)
            }}
          >
            <Sparkles className="i" /> Fix with AI
          </button>
        )}
        <button className="btn gh sm ib" aria-label="Close" onClick={onClose}>
          <X className="i" />
        </button>
      </div>
      <div ref={ref} className="mono" style={{ flex: 1, overflow: 'auto', padding: '4px 12px', fontSize: 11.5 }}>
        {kind === 'console' &&
          (entries.length === 0 ? (
            <div className="fa">No console messages.</div>
          ) : (
            entries.map((e, i) => (
              <div key={i} className={e.level === 'error' ? 't-error' : e.level === 'warning' ? 't-attention' : ''} style={{ whiteSpace: 'pre-wrap' }}>
                [{e.level}] {e.message} <span className="fa">{e.source ? `${e.source.split('/').pop()}:${e.line}` : ''}</span>
              </div>
            ))
          ))}
        {kind === 'logs' &&
          (lines.length === 0 ? (
            <div className="fa">No output yet.</div>
          ) : (
            lines.map((l, i) => (
              <div key={i} className={l.stream === 'stderr' ? 't-attention' : l.stream === 'system' ? 'fa' : ''} style={{ whiteSpace: 'pre-wrap' }}>
                {l.text}
              </div>
            ))
          ))}
      </div>
    </div>
  )
}

function OfflineState({ server, dev, onStart, onInstall, installing }: { server: RuntimeProcess | undefined; dev: import('@shared/types').DevCommand | null; onStart: () => void; onInstall: () => void; installing: boolean }) {
  const logs = useApp((s) => (server ? s.logs[server.id] : undefined))
  const setDraft = useApp((s) => s.setDraft)
  const setMode = useApp((s) => s.setMode)
  const box: React.CSSProperties = { margin: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, textAlign: 'center', maxWidth: 460, padding: 24 }
  if (installing) {
    return (
      <div style={box}>
        <Spinner />
        <b>Installing dependencies</b>
        <span className="mono fa" style={{ fontSize: 11.5 }}>{logs?.at(-1)?.text ?? `${dev?.packageManager ?? 'npm'} install`}</span>
      </div>
    )
  }
  if (server && (server.status === 'starting' || server.status === 'installing')) {
    return (
      <div style={box}>
        <Spinner />
        <b>Starting the dev server</b>
        <span className="mono fa" style={{ fontSize: 11.5 }}>{logs?.at(-1)?.text ?? server.command}</span>
      </div>
    )
  }
  if (server && server.status === 'error') {
    const tail = (logs ?? []).slice(-8).map((l) => l.text).join('\n')
    return (
      <div style={box}>
        <AlertTriangle className="i t-error" style={{ width: 20, height: 20 }} />
        <b>The project did not start</b>
        <span className="fa">{server.error}</span>
        {tail && <pre className="mono fa" style={{ textAlign: 'start', whiteSpace: 'pre-wrap', fontSize: 11, maxHeight: 140, overflow: 'auto', width: '100%', background: 'var(--s1)', border: '1px solid var(--bd)', padding: 8 }}>{tail}</pre>}
        <div className="row">
          <button className="btn sm" onClick={onStart}>
            <RotateCw className="i" /> Try again
          </button>
          <button
            className="btn sm"
            onClick={() => {
              setMode('build')
              setDraft(`The project fails to start (${server.error}). Recent output:\n${tail}\n\nFind the cause and fix it, then start the preview.`)
            }}
          >
            <Sparkles className="i" /> Fix with AI
          </button>
        </div>
      </div>
    )
  }
  if (!dev) {
    return (
      <div style={box}>
        <WifiOff className="i fa" style={{ width: 20, height: 20 }} />
        <b>Nothing to preview yet</b>
        <span className="fa">KAIIDE found no dev script in package.json and no index.html. Ask the assistant to build the first page, and the preview appears here.</span>
        <button
          className="btn sm"
          onClick={() => {
            setMode('build')
            setDraft('Create the first version of this website and start the live preview.')
          }}
        >
          <Sparkles className="i" /> Build the first page
        </button>
      </div>
    )
  }
  if (dev.needsInstall) {
    return (
      <div style={box}>
        <Download className="i fa" style={{ width: 20, height: 20 }} />
        <b>Dependencies are not installed</b>
        <span className="fa">
          Run <span className="mono">{dev.packageManager ?? 'npm'} install</span> in this project, then start <span className="mono">{dev.packageManager ?? 'npm'} run {dev.script}</span>. This downloads packages from the internet and runs their install scripts on this computer.
        </span>
        <button className="btn pri sm" onClick={onInstall}>
          <Download className="i" /> Install and run
        </button>
      </div>
    )
  }
  return (
    <div style={box}>
      <WifiOff className="i fa" style={{ width: 20, height: 20 }} />
      <b>Preview offline</b>
      <span className="mono fa" style={{ fontSize: 11.5 }}>{dev.kind === 'static' ? `static site · ${dev.root === '.' ? 'project root' : dev.root}` : `${dev.packageManager ?? 'npm'} run ${dev.script}`}</span>
      <button className="btn sm" onClick={onStart} data-testid="preview-run">
        <Play className="i" /> Run
      </button>
    </div>
  )
}
