import type { ModelInfo, ProviderConfig, ProviderStatus, PullProgress } from '@shared/types'
import type { EventBus } from '../../lib/events'
import { UserError } from '../../lib/errors'
import type { SettingsService } from '../settings/settings'
import { OllamaProvider } from './ollama'
import { OpenAICompatibleProvider } from './openai-compatible'
import { AnthropicProvider } from './anthropic'
import { type AiProvider, isLoopback } from './provider'

/**
 * AI Provider Manager. Owns provider instances built from settings, the Ollama model
 * lifecycle (pull/delete) and the consent rule for non-local endpoints.
 */
export class AiManager {
  private providers = new Map<string, AiProvider>()
  private pulls = new Map<string, AbortController>()
  private lastStatus: ProviderStatus | null = null

  constructor(
    private readonly settings: SettingsService,
    private readonly bus: EventBus
  ) {}

  private build(config: ProviderConfig): AiProvider {
    if (config.kind === 'ollama') return new OllamaProvider(config)
    if (config.kind === 'anthropic') return new AnthropicProvider(config, () => this.settings.getApiKey(config.id))
    return new OpenAICompatibleProvider(config, () => this.settings.getApiKey(config.id))
  }

  provider(id?: string): AiProvider {
    const s = this.settings.get()
    const pid = id ?? s.activeProviderId
    const config = s.providers.find((p) => p.id === pid)
    if (!config) throw new UserError(`Unknown AI provider ${pid}`)
    if (!config.enabled) throw new UserError(`${config.name} is turned off in Settings`)
    const cached = this.providers.get(pid)
    if (cached && JSON.stringify(cached.config) === JSON.stringify(config)) return cached
    const p = this.build(config)
    this.providers.set(pid, p)
    return p
  }

  ollama(): OllamaProvider {
    const p = this.provider('ollama')
    if (!(p instanceof OllamaProvider)) throw new UserError('Ollama provider is misconfigured')
    return p
  }

  /** Resolve "providerId:model" or a bare model name to its provider. */
  resolveModel(model: string): { provider: AiProvider; model: string } {
    const s = this.settings.get()
    const idx = model.indexOf('::')
    if (idx > 0) {
      const pid = model.slice(0, idx)
      if (s.providers.some((p) => p.id === pid)) return { provider: this.provider(pid), model: model.slice(idx + 2) }
    }
    return { provider: this.provider(s.activeProviderId), model }
  }

  /**
   * Enforces "never send project files to external AI providers without authorization" and
   * offline mode.
   */
  assertMaySendProjectContext(provider: AiProvider): void {
    const s = this.settings.get()
    const local = isLoopback(provider.config.baseUrl)
    if (s.offlineMode && !local) throw new UserError('Offline mode is on, so KAIIDE only talks to AI models on this computer.')
    if (!local && !provider.config.allowProjectContext) {
      throw new UserError(`${provider.config.name} is not on this computer. Allow it to receive project files in Settings > AI models first.`)
    }
  }

  async status(): Promise<ProviderStatus> {
    const status = await this.provider().status()
    this.lastStatus = status
    this.bus.emit({ type: 'ai:status', status })
    return status
  }

  cachedStatus(): ProviderStatus | null {
    return this.lastStatus
  }

  async testConnection(providerId: string): Promise<ProviderStatus> {
    const status = await this.provider(providerId).status()
    if (providerId === this.settings.get().activeProviderId) {
      this.lastStatus = status
      this.bus.emit({ type: 'ai:status', status })
    }
    return status
  }

  async models(providerId?: string): Promise<ModelInfo[]> {
    return this.provider(providerId).listModels()
  }

  /**
   * Models from every provider that is switched on: local first, then cloud. A provider that
   * fails is reported in errors instead of hiding the others. Offline mode skips remote ones.
   */
  async allModels(): Promise<{ models: ModelInfo[]; errors: { providerId: string; name: string; error: string }[] }> {
    const s = this.settings.get()
    const configs = s.providers.filter((p) => p.enabled && (!s.offlineMode || isLoopback(p.baseUrl)))
    const results = await Promise.all(
      configs.map(async (c) => {
        try {
          return { models: await this.provider(c.id).listModels(), error: null }
        } catch (err) {
          return { models: [] as ModelInfo[], error: { providerId: c.id, name: c.name, error: (err as Error).message } }
        }
      })
    )
    return {
      models: results.flatMap((r) => r.models),
      errors: results.flatMap((r) => (r.error ? [r.error] : []))
    }
  }

  pull(model: string): void {
    if (this.pulls.has(model)) return
    if (!/^[a-zA-Z0-9._\-/:]+$/.test(model)) throw new UserError('Invalid model name')
    const controller = new AbortController()
    this.pulls.set(model, controller)
    const emit = (p: PullProgress): void => this.bus.emit({ type: 'ai:pull', progress: p })
    emit({ model, status: 'starting', completed: null, total: null, done: false, error: null })
    this.ollama()
      .pull(model, emit, controller.signal)
      .then(() => emit({ model, status: 'success', completed: null, total: null, done: true, error: null }))
      .catch((err: Error) => emit({ model, status: controller.signal.aborted ? 'cancelled' : 'error', completed: null, total: null, done: true, error: err.message }))
      .finally(() => this.pulls.delete(model))
  }

  cancelPull(model: string): void {
    this.pulls.get(model)?.abort()
  }

  async remove(model: string): Promise<void> {
    await this.ollama().remove(model)
  }
}
