import { Cloud, Cpu, Download, RefreshCw } from 'lucide-react'
import { useApp } from '../store/app'
import { invoke } from '../lib/api'
import { modelLabel, modelProvider } from '../lib/format'

export type AiReadiness =
  | { ready: true }
  | { ready: false; reason: 'checking' | 'no-ollama' | 'no-local-model' | 'no-model' | 'cloud-off' | 'model-missing'; detail: string }

/** Whether the chosen model can answer right now, and if not, why, in plain words. */
export function useAiReadiness(): AiReadiness {
  const status = useApp((s) => s.aiStatus)
  const current = useApp((s) => s.currentModel())
  const settings = useApp((s) => s.settings)
  const all = useApp((s) => s.allModels)
  const provider = modelProvider(current)
  const hasCloud = (settings?.providers ?? []).some((p) => p.id !== 'ollama' && p.enabled)
  if (!current) {
    if (!status) return { ready: false, reason: 'checking', detail: 'Checking for AI…' }
    if (!status.reachable && !hasCloud) return { ready: false, reason: 'no-ollama', detail: 'No AI is set up yet.' }
    if (!hasCloud) return { ready: false, reason: 'no-local-model', detail: 'Ollama is running but has no model yet.' }
    return { ready: false, reason: 'no-model', detail: 'Choose a model in the model menu at the top.' }
  }
  if (provider === 'ollama') {
    if (!status) return { ready: false, reason: 'checking', detail: 'Checking for AI…' }
    if (!status.reachable) return { ready: false, reason: 'no-ollama', detail: `Local AI (Ollama) is not running, so ${modelLabel(current)} can't answer.` }
    if (all.length && !all.some((m) => m.ref === current)) return { ready: false, reason: 'model-missing', detail: `${current} is not installed in Ollama.` }
    return { ready: true }
  }
  const p = settings?.providers.find((x) => x.id === provider)
  if (!p?.enabled || !p.hasApiKey) return { ready: false, reason: 'cloud-off', detail: `${p?.name ?? provider} has no API key saved.` }
  return { ready: true }
}

/**
 * Shown wherever the user would otherwise hit a dead end because no AI is usable: two clear
 * ways forward, local or cloud, with the next concrete step for each.
 */
export function AiSetupCard({ compact = false }: { compact?: boolean }) {
  const r = useAiReadiness()
  const openSettings = useApp((s) => s.openSettings)
  const refresh = useApp((s) => s.refreshModels)
  const run = useApp((s) => s.run)
  if (r.ready || r.reason === 'checking') return null
  const recheck = async (): Promise<void> => {
    const st = await run(invoke('ai:testConnection', { providerId: 'ollama' }))
    if (st) useApp.setState({ aiStatus: st })
    await refresh()
  }
  return (
    <div className="pn" style={{ padding: 14, borderColor: 'var(--y)', display: 'flex', flexDirection: 'column', gap: 10 }} data-testid="ai-setup">
      <div>
        <div style={{ fontWeight: 600 }}>Set up AI to start building</div>
        <div className="mu" style={{ fontSize: 12.5, marginTop: 2 }}>{r.detail} KAIIDE needs one of these two options:</div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: compact ? '1fr' : '1fr 1fr', gap: 10 }}>
        <div className="pn" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="row" style={{ fontWeight: 500 }}>
            <Cpu className="i" /> Local AI <span className="chip">Free · private</span>
          </div>
          <ol className="mu" style={{ margin: 0, paddingInlineStart: 18, fontSize: 12.5 }}>
            <li>Install Ollama and open it.</li>
            <li>Download a model (we suggest qwen2.5-coder:7b) in Settings → AI models.</li>
          </ol>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button className="btn sm" onClick={() => void invoke('app:openExternal', { url: 'https://ollama.com/download' })}>
              <Download className="i" /> Get Ollama
            </button>
            <button className="btn gh sm" onClick={() => void recheck()}>
              <RefreshCw className="i" /> Check again
            </button>
            <button className="btn gh sm" onClick={() => openSettings('models')}>Download a model</button>
          </div>
        </div>
        <div className="pn" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="row" style={{ fontWeight: 500 }}>
            <Cloud className="i" /> Cloud AI <span className="chip">ChatGPT · Claude · Gemini</span>
          </div>
          <ol className="mu" style={{ margin: 0, paddingInlineStart: 18, fontSize: 12.5 }}>
            <li>Paste an API key from OpenAI, Anthropic or Google.</li>
            <li>Allow it to read your project, then pick its model at the top.</li>
          </ol>
          <div className="row">
            <button className="btn sm pri" onClick={() => openSettings('models')}>
              <Cloud className="i" /> Add an API key
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
