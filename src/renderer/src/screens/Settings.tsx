import { useEffect, useState } from 'react'
import { Cpu, Eye, Globe, Plug, ShieldCheck, Server, MonitorSmartphone, Brain, Keyboard, SlidersHorizontal, ChevronLeft, RefreshCw, Download, Trash2, Plus, Server as ServerIcon, X, Cloud } from 'lucide-react'
import type { AppSettings, HardwareSnapshot, ModelSuggestion, PermissionDecision, PermissionLevel, ProviderConfig, ToolchainInfo } from '@shared/types'
import { useApp, type SettingsTab } from '../store/app'
import { invoke } from '../lib/api'
import { bytes, modelLabel } from '../lib/format'
import { useT } from '../lib/i18n'
import { HeaderBar } from '../components/Header'
import { Modal, NotImplemented, Panel, Spinner } from '../components/ui'

const TABS: { id: SettingsTab; label: string; icon: typeof Cpu }[] = [
  { id: 'models', label: 'AI models', icon: Cpu },
  { id: 'appearance', label: 'Appearance', icon: Eye },
  { id: 'language', label: 'Language', icon: Globe },
  { id: 'permissions', label: 'Permissions', icon: ShieldCheck },
  { id: 'environments', label: 'Dev environments', icon: Server },
  { id: 'privacy', label: 'Memory and privacy', icon: Brain },
  { id: 'mcp', label: 'MCP servers', icon: Plug },
  { id: 'browser', label: 'Browser agent', icon: MonitorSmartphone },
  { id: 'shortcuts', label: 'Keyboard shortcuts', icon: Keyboard },
  { id: 'advanced', label: 'Advanced', icon: SlidersHorizontal }
]

export function SettingsScreen() {
  const t = useT()
  const tab = useApp((s) => s.settingsTab)
  const projectId = useApp((s) => s.projectId)
  const project = useApp((s) => s.projects.find((p) => p.id === s.projectId))
  const setScreen = useApp((s) => s.setScreen)
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <HeaderBar>
        <span style={{ fontWeight: 500 }}>{t('Settings')}</span>
      </HeaderBar>
      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        <aside style={{ width: 230, borderInlineEnd: '1px solid var(--bd)', background: 'var(--s1)', padding: 10, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <div className="lbl" style={{ padding: '4px 10px 8px' }}>{t('Settings')}</div>
          {TABS.map((x) => (
            <button key={x.id} className="btn gh" style={{ justifyContent: 'flex-start', height: 30, color: tab === x.id ? 'var(--tx)' : undefined, background: tab === x.id ? 'var(--s3)' : undefined }} onClick={() => useApp.setState({ settingsTab: x.id })}>
              <x.icon className="i" /> {t(x.label)}
            </button>
          ))}
          <div style={{ flex: 1 }} />
          <button className="btn gh" style={{ justifyContent: 'flex-start' }} onClick={() => setScreen(projectId ? 'workspace' : 'projects')}>
            <ChevronLeft className="i flip-rtl" /> {project ? `${t('Back to project')} · ${project.name}` : t('Projects')}
          </button>
        </aside>
        <main style={{ flex: 1, overflow: 'auto', padding: '20px 24px' }}>
          {tab === 'models' && <ModelsTab />}
          {tab === 'appearance' && <AppearanceTab />}
          {tab === 'language' && <LanguageTab />}
          {tab === 'permissions' && <PermissionsTab />}
          {tab === 'environments' && <EnvironmentsTab />}
          {tab === 'privacy' && <PrivacyTab />}
          {tab === 'mcp' && (
            <NotImplemented title="MCP integration" phase={6}>
              Local and remote MCP servers with per-tool permissions.
            </NotImplemented>
          )}
          {tab === 'browser' && (
            <NotImplemented title="Browser agent" phase={4}>
              A Playwright-driven browser workspace with live view, manual takeover and approvals for sensitive actions.
            </NotImplemented>
          )}
          {tab === 'shortcuts' && <ShortcutsTab />}
          {tab === 'advanced' && <AdvancedTab />}
        </main>
      </div>
    </div>
  )
}

function H({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <h1 style={{ fontSize: 20, fontWeight: 600, margin: 0 }}>{title}</h1>
      {children && <div className="mu" style={{ marginTop: 4 }}>{children}</div>}
    </div>
  )
}

function useSettings(): [AppSettings, (p: Partial<AppSettings>) => Promise<void>] {
  const s = useApp((x) => x.settings)!
  const update = useApp((x) => x.updateSettings)
  return [s, update]
}

function ModelsTab() {
  const [settings, update] = useSettings()
  const status = useApp((s) => s.aiStatus)
  const models = useApp((s) => s.models)
  const pulls = useApp((s) => s.pulls)
  const refreshModels = useApp((s) => s.refreshModels)
  const run = useApp((s) => s.run)
  const [hw, setHw] = useState<HardwareSnapshot | null>(null)
  const [suggestions, setSuggestions] = useState<ModelSuggestion[]>([])
  const [endpoint, setEndpoint] = useState(settings.providers.find((p) => p.id === 'ollama')?.baseUrl ?? '')
  const [pullName, setPullName] = useState('')
  const [confirmPull, setConfirmPull] = useState<ModelSuggestion | null>(null)
  const [addProvider, setAddProvider] = useState(false)
  const [filter, setFilter] = useState<'all' | 'code' | 'reasoning' | 'embedding'>('all')

  useEffect(() => {
    let alive = true
    const tick = async (): Promise<void> => {
      const snap = await invoke('hardware:snapshot').catch(() => null)
      if (alive && snap) setHw(snap)
    }
    void tick()
    const timer = setInterval(() => void tick(), 2000)
    void invoke('ai:suggestions').then(setSuggestions).catch(() => undefined)
    void refreshModels()
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [refreshModels])

  const test = async (): Promise<void> => {
    const st = await run(invoke('ai:testConnection', { providerId: 'ollama' }))
    if (st) {
      useApp.setState({ aiStatus: st })
      if (st.reachable) void refreshModels()
    }
  }

  const saveEndpoint = async (): Promise<void> => {
    await update({ providers: settings.providers.map((p) => (p.id === 'ollama' ? { ...p, baseUrl: endpoint.trim() } : p)) })
    await test()
  }

  const installedNames = new Set(models.map((m) => m.name))
  const activePulls = Object.values(pulls).filter((p) => !p.done)
  const shownSuggestions = suggestions.filter((s) => !installedNames.has(s.name) && (filter === 'all' || s.kind === filter || (filter === 'code' && s.kind === 'code')))
  const chatModels = models.filter((m) => !m.capabilities.embedding)
  const allModels = useApp((s) => s.allModels)

  return (
    <div style={{ maxWidth: 1100, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <H title="AI models">Choose where the AI runs: on this computer with Ollama (free and private), or in the cloud with ChatGPT, Claude or Gemini using your own API key. Pick the model for each chat from the model menu.</H>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.2fr)', gap: 14 }}>
        <Panel title={<><ServerIcon className="i" /><b>Ollama {status?.version ?? ''}</b></>} extra={<span className="chip"><span className={`dot ${status?.reachable ? 'working' : status ? 'error' : 'not_configured'}`} />{status?.reachable ? 'LIVE · Connected' : status ? 'Not reachable' : 'Checking'}</span>}>
          <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <form className="row" onSubmit={(e) => { e.preventDefault(); void saveEndpoint() }}>
              <div className="field mono" style={{ flex: 1 }}>
                <input value={endpoint} onChange={(e) => setEndpoint(e.target.value)} aria-label="Ollama endpoint" />
              </div>
              <button className="btn" type="submit">
                <RefreshCw className="i" /> Test connection
              </button>
            </form>
            {status && !status.reachable && (
              <div className="pn" style={{ padding: 10, borderColor: 'var(--y)' }}>
                <div style={{ fontWeight: 500 }}>Ollama is not running at this address</div>
                <div className="fa" style={{ fontSize: 12, margin: '4px 0 8px' }}>{status.error}</div>
                <ol className="mu" style={{ margin: 0, paddingInlineStart: 18, fontSize: 12.5 }}>
                  <li>Install Ollama from ollama.com (macOS, Windows, Linux).</li>
                  <li>Start it: open the Ollama app, or run <span className="mono">ollama serve</span>.</li>
                  <li>Download a model below, or run <span className="mono">ollama pull qwen2.5-coder:7b</span>.</li>
                </ol>
                <button className="btn sm" style={{ marginTop: 8 }} onClick={() => void invoke('app:openExternal', { url: 'https://ollama.com/download' })}>
                  Open ollama.com/download
                </button>
              </div>
            )}
            <label className="row" style={{ alignItems: 'flex-start' }}>
              <input type="checkbox" checked={settings.offlineMode} onChange={(e) => void update({ offlineMode: e.target.checked })} style={{ marginTop: 3 }} />
              <span>
                <span style={{ fontWeight: 500 }}>Offline mode</span>
                <div className="fa" style={{ fontSize: 12 }}>Only talk to AI models on this computer. Remote providers are blocked.</div>
              </span>
            </label>
          </div>
        </Panel>
        <Panel title={<><b>This computer</b><span className="fa">{hw ? `${hw.cpuModel} · ${hw.cpuCores} threads` : ''}</span></>} extra={<span className="chip"><span className="dot working" />Live usage</span>}>
          {hw ? (
            <div style={{ padding: 12, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
              <Meter label="CPU" value={hw.cpuUsagePercent} text={hw.cpuUsagePercent === null ? 'measuring' : `${Math.round(hw.cpuUsagePercent)}%`} />
              <Meter label="RAM" value={(hw.memoryUsed / hw.memoryTotal) * 100} text={`${bytes(hw.memoryUsed)} / ${bytes(hw.memoryTotal)}`} />
              {hw.gpu ? (
                <>
                  <Meter label={`GPU · ${hw.gpu.name}`} value={hw.gpu.utilizationPercent} text={hw.gpu.utilizationPercent === null ? '–' : `${hw.gpu.utilizationPercent}%`} accent />
                  <Meter label="VRAM" value={hw.gpu.memoryUsed && hw.gpu.memoryTotal ? (hw.gpu.memoryUsed / hw.gpu.memoryTotal) * 100 : null} text={`${bytes(hw.gpu.memoryUsed)} / ${bytes(hw.gpu.memoryTotal)}`} />
                </>
              ) : (
                <div className="fa" style={{ gridColumn: '1 / -1', fontSize: 12 }}>{hw.gpuNote}</div>
              )}
              <Meter label="Free storage" value={hw.storageTotal && hw.storageFree !== null ? ((hw.storageTotal - hw.storageFree) / hw.storageTotal) * 100 : null} text={hw.storageFree !== null ? `${bytes(hw.storageFree)} free` : 'not measured'} />
              <div className="fa" style={{ fontSize: 12 }}>
                Loaded models: {models.filter((m) => m.loaded).map((m) => `${m.name}${m.vramBytes ? ` (${bytes(m.vramBytes)} VRAM)` : ''}`).join(', ') || 'none'}
              </div>
            </div>
          ) : (
            <div style={{ padding: 12 }}><Spinner /></div>
          )}
        </Panel>
      </div>

      <Panel title={<><b>Installed</b><span className="fa">{models.length} models · {bytes(models.reduce((a, m) => a + (m.sizeBytes ?? 0), 0))}</span></>} extra={<button className="btn gh sm" onClick={() => void refreshModels()}><RefreshCw className="i" /> Refresh</button>}>
        {models.length === 0 && <div className="fa" style={{ padding: 12 }}>{status?.reachable ? 'No models installed yet. Download one below.' : 'Connect to Ollama to see installed models.'}</div>}
        {models.length > 0 && (
          <table className="t">
            <thead>
              <tr>
                <th>Model</th>
                <th>Size</th>
                <th>Quant</th>
                <th>Context</th>
                <th>Capabilities</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {models.map((m) => (
                <tr key={m.id}>
                  <td className="mono">{m.name}</td>
                  <td>{bytes(m.sizeBytes)}</td>
                  <td className="mono">{m.quantization ?? '–'}</td>
                  <td>{m.contextLength ? `${Math.round(m.contextLength / 1024)}K` : '–'}</td>
                  <td>
                    <span className="row" style={{ gap: 3, flexWrap: 'wrap' }} title={m.capabilities.source === 'live' ? 'Reported by Ollama' : m.capabilities.source === 'registry' ? 'From KAIIDE capability registry' : 'Unknown'}>
                      {m.capabilities.tools && <span className="chip">tools</span>}
                      {m.capabilities.vision && <span className="chip">vision</span>}
                      {m.capabilities.reasoning && <span className="chip">reasoning</span>}
                      {m.capabilities.embedding && <span className="chip">embedding</span>}
                      {m.capabilities.coding && <span className="chip">code</span>}
                      {m.capabilities.source !== 'live' && <span className="chip sim">{m.capabilities.source}</span>}
                    </span>
                  </td>
                  <td>
                    <span className="row" style={{ gap: 6 }}>
                      <span className={`dot ${m.loaded ? 'working' : 'not_configured'}`} />
                      {m.loaded ? 'Loaded' : 'Idle'}
                      {settings.defaultModel === m.name && <span className="chip">default</span>}
                    </span>
                  </td>
                  <td style={{ textAlign: 'end', whiteSpace: 'nowrap' }}>
                    {!m.capabilities.embedding && settings.defaultModel !== m.name && (
                      <button className="btn gh sm" onClick={() => void update({ defaultModel: m.name })}>Use as default</button>
                    )}
                    <button
                      className="btn gh sm ib"
                      aria-label={`Delete ${m.name}`}
                      onClick={async () => {
                        if (!window.confirm(`Delete ${m.name} from Ollama? You can download it again later.`)) return
                        await run(invoke('ai:delete', { model: m.name }))
                        void refreshModels()
                      }}
                    >
                      <Trash2 className="i" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {activePulls.map((p) => (
          <div key={p.model} className="li">
            <Download className="i t-in_progress" />
            <span className="mono">{p.model}</span>
            <span className="fa" style={{ fontSize: 12 }}>{p.status}{p.total ? ` · ${bytes(p.completed)} of ${bytes(p.total)}` : ''}</span>
            <div className="meter acc" style={{ flex: 1 }}>
              <span style={{ width: p.total ? `${((p.completed ?? 0) / p.total) * 100}%` : '5%' }} />
            </div>
            <button className="btn sm" onClick={() => void invoke('ai:cancelPull', { model: p.model })}>Cancel</button>
          </div>
        ))}
      </Panel>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.3fr) minmax(0,1fr)', gap: 14, alignItems: 'start' }}>
        <Panel title={<><b>Available</b><span className="fa">Checked against this computer</span></>} extra={<div className="seg">{(['all', 'code', 'reasoning', 'embedding'] as const).map((f) => <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{f[0]!.toUpperCase() + f.slice(1)}</button>)}</div>}>
          <form className="row" style={{ padding: 12 }} onSubmit={(e) => { e.preventDefault(); if (pullName.trim()) { void run(invoke('ai:pull', { model: pullName.trim() })); setPullName('') } }}>
            <div className="field mono" style={{ flex: 1 }}>
              <input value={pullName} onChange={(e) => setPullName(e.target.value)} placeholder="Any Ollama model, e.g. mistral:7b" aria-label="Model to download" />
            </div>
            <button className="btn" type="submit" disabled={!pullName.trim() || !status?.reachable}>
              <Download className="i" /> Download
            </button>
          </form>
          <table className="t">
            <thead>
              <tr>
                <th>Model</th>
                <th>Kind</th>
                <th>Size</th>
                <th>On this computer</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shownSuggestions.map((s) => (
                <tr key={s.name}>
                  <td className="mono">{s.name}</td>
                  <td className="mu">{s.kind}</td>
                  <td>{s.approxSizeGB} GB</td>
                  <td title={s.reason}>
                    <span className="row" style={{ gap: 6 }}>
                      <span className={`dot ${s.fit === 'fits' ? 'working' : s.fit === 'tight' ? 'attention' : 'error'}`} />
                      {s.fit === 'fits' ? 'Fits' : s.fit === 'tight' ? 'Tight, slower' : 'Exceeds memory'}
                    </span>
                  </td>
                  <td style={{ textAlign: 'end' }}>
                    <button className="btn sm" disabled={!status?.reachable || Boolean(pulls[s.name] && !pulls[s.name]!.done)} onClick={() => (s.fit === 'fits' ? void run(invoke('ai:pull', { model: s.name })) : setConfirmPull(s))}>
                      <Download className="i" /> Download
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Panel title={<><Cloud className="i" /><b>Cloud AI</b><span className="chip sim">Optional · your own API key</span></>}>
            <div className="fa" style={{ padding: '10px 12px 0', fontSize: 12.5 }}>
              Use ChatGPT, Claude or Gemini instead of a local model. You pay the provider for what you use. Keys are stored in your system keychain, and project files are only sent once you allow it below.
            </div>
            {settings.providers.filter((p) => CLOUD_KINDS.includes(p.kind)).map((p) => <CloudProviderCard key={p.id} p={p} />)}
          </Panel>
          <Panel title={<b>Model per mode</b>}>
            {(['ask', 'plan', 'build', 'review'] as const).map((mode) => (
              <div key={mode} className="li">
                <span style={{ width: 70, textTransform: 'capitalize' }}>{mode}</span>
                <div className="field mono" style={{ flex: 1 }}>
                  <select value={settings.modelPerMode[mode] ?? ''} onChange={(e) => void update({ modelPerMode: { ...settings.modelPerMode, [mode]: e.target.value || undefined } as AppSettings['modelPerMode'] })}>
                    <option value="">Default ({modelLabel(settings.defaultModel) || 'none'})</option>
                    {allModels.map((m) => (
                      <option key={m.id} value={m.ref}>{m.providerId === 'ollama' ? m.name : `${m.name} · ${m.providerId}`}</option>
                    ))}
                  </select>
                </div>
              </div>
            ))}
          </Panel>
          <Panel title={<><b>Context window</b><span className="mono fa">{Math.round(settings.contextWindow / 1024)}K tokens</span></>}>
            <div style={{ padding: 12 }}>
              <input type="range" min={4096} max={131072} step={4096} value={settings.contextWindow} onChange={(e) => void update({ contextWindow: Number(e.target.value) })} style={{ width: '100%' }} aria-label="Context window" />
              <div className="fa" style={{ fontSize: 12 }}>Longer context lets the model see more of the project but needs more memory. It is capped by what each model supports.</div>
              <div className="row" style={{ marginTop: 10 }}>
                <span style={{ width: 90 }}>Temperature</span>
                <input type="range" min={0} max={1} step={0.05} value={settings.temperature} onChange={(e) => void update({ temperature: Number(e.target.value) })} style={{ flex: 1 }} aria-label="Temperature" />
                <span className="mono fa">{settings.temperature.toFixed(2)}</span>
              </div>
            </div>
          </Panel>
          <Panel title={<><b>Other providers</b><span className="chip sim">Optional</span></>} extra={<button className="btn sm" onClick={() => setAddProvider(true)}><Plus className="i" /> Add</button>}>
            {settings.providers.filter((p) => p.kind === 'openai-compatible').length === 0 && <div className="fa" style={{ padding: 12, fontSize: 12.5 }}>LM Studio, llama.cpp server, a personal AI server or another endpoint with an OpenAI-compatible API. Never required.</div>}
            {settings.providers.filter((p) => p.kind === 'openai-compatible').map((p) => <ProviderRow key={p.id} p={p} />)}
          </Panel>
        </div>
      </div>
      {confirmPull && (
        <Modal title={`Download ${confirmPull.name}?`} onClose={() => setConfirmPull(null)} footer={<><button className="btn gh" onClick={() => setConfirmPull(null)}>Cancel</button><button className="btn pri" onClick={() => { void run(invoke('ai:pull', { model: confirmPull.name })); setConfirmPull(null) }}>Download anyway</button></>}>
          <p className="t-attention" style={{ marginTop: 0 }}>{confirmPull.reason}</p>
          <p className="mu">The model may run partly on the CPU and respond slowly, or fail to load.</p>
        </Modal>
      )}
      {addProvider && <AddProviderDialog onClose={() => setAddProvider(false)} />}
    </div>
  )
}

function Meter({ label, value, text, accent }: { label: string; value: number | null; text: string; accent?: boolean }) {
  return (
    <div>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
        <span className="lbl">{label}</span>
        <span className="mono">{text}</span>
      </div>
      <div className={`meter ${accent ? 'acc' : ''}`}>
        <span style={{ width: value === null ? 0 : `${Math.min(100, Math.max(0, value))}%` }} />
      </div>
    </div>
  )
}

function ProviderRow({ p }: { p: ProviderConfig }) {
  const [settings, update] = useSettings()
  const run = useApp((s) => s.run)
  const [status, setStatus] = useState<string | null>(null)
  const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(p.baseUrl)
  return (
    <div className="li" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
      <div className="row">
        <span className={`dot ${p.enabled ? 'working' : 'not_configured'}`} />
        <b style={{ fontWeight: 500 }}>{p.name}</b>
        <span className="mono fa" style={{ fontSize: 11, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.baseUrl}</span>
        <button className="btn gh sm" onClick={async () => { const st = await run(invoke('ai:testConnection', { providerId: p.id })); setStatus(st ? (st.reachable ? 'Connected' : st.error) : null) }}>Test</button>
        <button className="btn gh sm ib" aria-label={`Remove ${p.name}`} onClick={() => void update({ providers: settings.providers.filter((x) => x.id !== p.id), activeProviderId: settings.activeProviderId === p.id ? 'ollama' : settings.activeProviderId })}>
          <X className="i" />
        </button>
      </div>
      {status && <div className="fa" style={{ fontSize: 12 }}>{status}</div>}
      <label className="row" style={{ fontSize: 12.5 }}>
        <input type="checkbox" checked={settings.activeProviderId === p.id} onChange={(e) => void update({ activeProviderId: e.target.checked ? p.id : 'ollama' })} />
        Use this provider for the assistant instead of Ollama
      </label>
      {!local && (
        <label className="row" style={{ fontSize: 12.5 }}>
          <input type="checkbox" checked={p.allowProjectContext} onChange={(e) => void update({ providers: settings.providers.map((x) => (x.id === p.id ? { ...x, allowProjectContext: e.target.checked } : x)) })} />
          Allow sending project files to this remote provider
        </label>
      )}
    </div>
  )
}

const CLOUD_KINDS: ProviderConfig['kind'][] = ['openai', 'anthropic', 'gemini']
const KEY_PAGES: Record<string, string> = {
  openai: 'https://platform.openai.com/api-keys',
  anthropic: 'https://platform.claude.com/settings/keys',
  gemini: 'https://aistudio.google.com/apikey'
}

function CloudProviderCard({ p }: { p: ProviderConfig }) {
  const [settings, update] = useSettings()
  const run = useApp((s) => s.run)
  const refreshModels = useApp((s) => s.refreshModels)
  const [key, setKey] = useState('')
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const test = async (): Promise<void> => {
    setBusy(true)
    const st = await run(invoke('ai:testConnection', { providerId: p.id }))
    setBusy(false)
    if (st) setStatus({ ok: st.reachable, text: st.reachable ? 'Connected. The key works.' : st.error ?? 'Not reachable' })
    void refreshModels()
  }
  const save = async (): Promise<void> => {
    if (!key.trim()) return
    const ok = await run(invoke('settings:setApiKey', { providerId: p.id, apiKey: key.trim() }))
    setKey('')
    if (ok) await test()
  }
  const remove = async (): Promise<void> => {
    await run(invoke('settings:setApiKey', { providerId: p.id, apiKey: '' }))
    setStatus(null)
    void refreshModels()
  }
  return (
    <div className="li" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }} data-testid={`cloud-${p.id}`}>
      <div className="row">
        <span className={`dot ${p.hasApiKey ? (status && !status.ok ? 'error' : 'working') : 'not_configured'}`} />
        <b style={{ fontWeight: 500, flex: 1 }}>{p.name}</b>
        {p.hasApiKey ? <span className="chip">Key saved</span> : <span className="chip sim">No key</span>}
      </div>
      {p.hasApiKey ? (
        <div className="row">
          <button className="btn sm" disabled={busy} onClick={() => void test()}>
            <RefreshCw className="i" /> Test
          </button>
          <button className="btn gh sm" onClick={() => void remove()}>Remove key</button>
        </div>
      ) : (
        <form className="row" onSubmit={(e) => { e.preventDefault(); void save() }}>
          <div className="field mono" style={{ flex: 1 }}>
            <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Paste API key" aria-label={`${p.name} API key`} autoComplete="off" spellCheck={false} />
          </div>
          <button className="btn sm pri" type="submit" disabled={!key.trim()}>Save</button>
          <button className="btn gh sm" type="button" onClick={() => void invoke('app:openExternal', { url: KEY_PAGES[p.kind] ?? '' })}>Get a key</button>
        </form>
      )}
      {status && <div className={status.ok ? 't-working' : 't-error'} style={{ fontSize: 12 }}>{status.text}</div>}
      {p.hasApiKey && (
        <label className="row" style={{ fontSize: 12.5, alignItems: 'flex-start' }}>
          <input type="checkbox" checked={p.allowProjectContext} style={{ marginTop: 3 }} onChange={(e) => void update({ providers: settings.providers.map((x) => (x.id === p.id ? { ...x, allowProjectContext: e.target.checked } : x)) })} />
          <span>
            Allow sending project files to {p.name.replace(/\s*\(.*\)/, '')}
            <div className="fa" style={{ fontSize: 12 }}>Needed for the assistant to work on a project. Files that may hold secrets (.env, keys) are never sent.</div>
          </span>
        </label>
      )}
    </div>
  )
}

function AddProviderDialog({ onClose }: { onClose: () => void }) {
  const [settings, update] = useSettings()
  const run = useApp((s) => s.run)
  const [name, setName] = useState('LM Studio')
  const [url, setUrl] = useState('http://localhost:1234/v1')
  const [key, setKey] = useState('')
  const save = async (): Promise<void> => {
    const id = `p${Date.now().toString(36)}`
    await update({ providers: [...settings.providers, { id, kind: 'openai-compatible', name, baseUrl: url, enabled: true, allowProjectContext: false, hasApiKey: false }] })
    if (key) await run(invoke('settings:setApiKey', { providerId: id, apiKey: key }))
    onClose()
  }
  return (
    <Modal title="Add an OpenAI-compatible provider" onClose={onClose} footer={<button className="btn pri" disabled={!name || !/^https?:\/\//.test(url)} onClick={() => void save()}>Add provider</button>}>
      <div style={{ display: 'grid', gridTemplateColumns: '120px 1fr', gap: '10px 12px', alignItems: 'center' }}>
        <label className="fa">Name</label>
        <input className="field" value={name} onChange={(e) => setName(e.target.value)} />
        <label className="fa">Base URL</label>
        <input className="field mono" value={url} onChange={(e) => setUrl(e.target.value)} />
        <label className="fa">API key</label>
        <input className="field mono" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Optional; stored with the OS keychain" />
      </div>
      <p className="fa" style={{ fontSize: 12, marginBottom: 0 }}>Keys are encrypted with your operating system's credential storage (Electron safeStorage). Remote providers never receive project files until you allow it.</p>
    </Modal>
  )
}

function AppearanceTab() {
  const t = useT()
  const [settings, update] = useSettings()
  return (
    <div style={{ maxWidth: 640 }}>
      <H title={t('Appearance')} />
      <Panel title={<b>Theme</b>}>
        <div style={{ padding: 12 }}>
          <div className="seg">
            {(['light', 'dark', 'system'] as const).map((th) => (
              <button key={th} className={settings.theme === th ? 'on' : ''} onClick={() => void update({ theme: th })}>
                {t(th[0]!.toUpperCase() + th.slice(1))}
              </button>
            ))}
          </div>
        </div>
      </Panel>
    </div>
  )
}

function LanguageTab() {
  const t = useT()
  const [settings, update] = useSettings()
  const langs = [
    ['en', 'English'],
    ['de', 'Deutsch'],
    ['fa', 'فارسی (راست به چپ)']
  ] as const
  return (
    <div style={{ maxWidth: 640 }}>
      <H title={t('Language')}>Translations cover the main interface in this version; some detail text is still English.</H>
      <Panel>
        {langs.map(([code, label]) => (
          <label key={code} className="li" style={{ cursor: 'pointer' }}>
            <input type="radio" name="lang" checked={settings.language === code} onChange={() => void update({ language: code })} />
            {label}
          </label>
        ))}
      </Panel>
    </div>
  )
}

const LEVELS: { id: PermissionLevel; label: string; detail: string }[] = [
  { id: 'read', label: 'Look at the project', detail: 'List, read and search project files, logs and the preview. Never changes anything.' },
  { id: 'edit', label: 'Change files', detail: 'Create and change files inside the project. Deleting a file always asks.' },
  { id: 'command', label: 'Run commands', detail: 'Install packages and start your app on this computer. Runs as you, not in a sandbox.' },
  { id: 'network', label: 'Use the internet', detail: 'Not used yet. For features coming later.' },
  { id: 'browser', label: 'Control a browser', detail: 'Not used yet. For the browser agent coming later.' },
  { id: 'database', label: 'Change databases', detail: 'Not used yet. For database tools coming later.' },
  { id: 'external', label: 'Act outside your computer', detail: 'Submitting forms, payments, publishing. Off by default.' }
]

function PermissionsTab() {
  const [settings, update] = useSettings()
  const [cmd, setCmd] = useState('')
  return (
    <div style={{ maxWidth: 820, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <H title="Permissions">Choose what the AI may do on its own. Allow: it just does it. Ask: you approve each time (recommended). Deny: never. Risky actions such as deleting files always ask.</H>
      <Panel>
        <table className="t">
          <tbody>
            {LEVELS.map((l) => (
              <tr key={l.id}>
                <td style={{ width: 200, fontWeight: 500 }}>{l.label}</td>
                <td className="fa">{l.detail}</td>
                <td style={{ width: 200 }}>
                  <div className="seg">
                    {(['allow', 'ask', 'deny'] as PermissionDecision[]).map((d) => (
                      <button key={d} className={settings.permissions[l.id] === d ? 'on' : ''} disabled={l.id === 'external' && d === 'allow'} onClick={() => void update({ permissions: { ...settings.permissions, [l.id]: d } })}>
                        {d[0]!.toUpperCase() + d.slice(1)}
                      </button>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <Panel title={<><b>Trusted commands</b><span className="fa">run without asking when command execution is set to Ask</span></>}>
        {settings.trustedCommands.map((c) => (
          <div key={c} className="li">
            <span className="mono" style={{ flex: 1 }}>{c}</span>
            <button className="btn gh sm ib" aria-label={`Remove ${c}`} onClick={() => void update({ trustedCommands: settings.trustedCommands.filter((x) => x !== c) })}>
              <X className="i" />
            </button>
          </div>
        ))}
        <form className="row" style={{ padding: 12 }} onSubmit={(e) => { e.preventDefault(); if (cmd.trim()) { void update({ trustedCommands: [...new Set([...settings.trustedCommands, cmd.trim()])] }); setCmd('') } }}>
          <div className="field mono" style={{ flex: 1 }}>
            <input value={cmd} onChange={(e) => setCmd(e.target.value)} placeholder='e.g. "npm run build" or "npm install *"' />
          </div>
          <button className="btn" type="submit">Add</button>
        </form>
      </Panel>
      <Panel title={<b>Agent limits</b>}>
        <div style={{ padding: 12, display: 'grid', gridTemplateColumns: '220px 120px', gap: '8px 12px', alignItems: 'center' }}>
          <span>Steps per request</span>
          <input className="field" type="number" min={1} max={200} value={settings.agent.maxSteps} onChange={(e) => void update({ agent: { ...settings.agent, maxSteps: Number(e.target.value) || 1 } })} />
          <span>Retries after failed actions</span>
          <input className="field" type="number" min={0} max={10} value={settings.agent.maxToolRetries} onChange={(e) => void update({ agent: { ...settings.agent, maxToolRetries: Number(e.target.value) || 0 } })} />
          <span>Command timeout (seconds)</span>
          <input className="field" type="number" min={5} max={3600} value={settings.agent.commandTimeoutSec} onChange={(e) => void update({ agent: { ...settings.agent, commandTimeoutSec: Number(e.target.value) || 60 } })} />
        </div>
      </Panel>
    </div>
  )
}

function EnvironmentsTab() {
  const [tools, setTools] = useState<ToolchainInfo[] | null>(null)
  const load = (): void => {
    setTools(null)
    void invoke('runtime:toolchains').then(setTools)
  }
  useEffect(load, [])
  return (
    <div style={{ maxWidth: 760 }}>
      <H title="Dev environments">Development tools found on this computer's PATH.</H>
      <Panel extra={<button className="btn gh sm" onClick={load}><RefreshCw className="i" /> Detect again</button>} title={<b>Runtimes and tools</b>}>
        {!tools && <div style={{ padding: 12 }}><Spinner /></div>}
        {tools && (
          <table className="t">
            <tbody>
              {tools.map((x) => (
                <tr key={x.name}>
                  <td style={{ fontWeight: 500 }}>{x.name}</td>
                  <td className="mono fa">{x.command}</td>
                  <td>
                    <span className="row" style={{ gap: 6 }}>
                      <span className={`dot ${x.available ? 'working' : 'not_configured'}`} />
                      {x.available ? x.version : 'Not found'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  )
}

function PrivacyTab() {
  const [settings, update] = useSettings()
  const info = useApp((s) => s.info)
  return (
    <div style={{ maxWidth: 760, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <H title="Memory and privacy" />
      <Panel title={<b>Where your data lives</b>}>
        <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div>Projects, conversations, checkpoints metadata and settings are stored locally in:</div>
          <div className="mono fa">{info?.userDataPath}/kaiide.db</div>
          <div>Telemetry: <b>off</b>. KAIIDE sends no usage data.</div>
          <div>Secrets: values in .env and key files are never read into AI context; API keys are encrypted with the OS credential store.</div>
        </div>
      </Panel>
      <Panel title={<b>Remote AI</b>}>
        <label className="li">
          <input type="checkbox" checked={settings.offlineMode} onChange={(e) => void update({ offlineMode: e.target.checked })} />
          Offline mode: block every remote AI provider
        </label>
      </Panel>
      <NotImplemented title="Project and global memory" phase={3}>
        Local embeddings, semantic search, verified knowledge with review, edit, delete, export and import.
      </NotImplemented>
    </div>
  )
}

function ShortcutsTab() {
  const rows = [
    ['Enter', 'Send the message'],
    ['Shift + Enter', 'New line in the message'],
    ['Esc', 'Stop element selection in the preview, close dialogs and menus, exit preview fullscreen'],
    ['Arrow keys on the divider', 'Resize the assistant and workspace panels'],
    ['Double-click the divider', 'Reset panels to 35 / 65']
  ]
  return (
    <div style={{ maxWidth: 640 }}>
      <H title="Keyboard shortcuts">Custom key bindings are not configurable yet.</H>
      <Panel>
        <table className="t">
          <tbody>
            {rows.map(([k, d]) => (
              <tr key={k}>
                <td className="mono" style={{ width: 220 }}>{k}</td>
                <td>{d}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </div>
  )
}

function AdvancedTab() {
  const [settings, update] = useSettings()
  const info = useApp((s) => s.info)
  return (
    <div style={{ maxWidth: 760, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <H title="Advanced" />
      <Panel>
        <label className="li" style={{ alignItems: 'flex-start' }}>
          <input type="checkbox" checked={settings.developerMode} onChange={(e) => void update({ developerMode: e.target.checked })} style={{ marginTop: 3 }} />
          <span>
            <b style={{ fontWeight: 500 }}>Developer tools</b>
            <div className="fa" style={{ fontSize: 12 }}>Show raw tool inputs and outputs, and exact diffs in approval requests.</div>
          </span>
        </label>
      </Panel>
      <Panel title={<b>About</b>}>
        <div style={{ padding: 12 }} className="mono fa">
          KAIIDE {info?.version} · Electron {info?.electron} · Node {info?.node} · {info?.platform}/{info?.arch}
        </div>
      </Panel>
    </div>
  )
}
