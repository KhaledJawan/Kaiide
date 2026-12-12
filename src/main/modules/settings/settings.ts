import type { AppSettings } from '@shared/types'
import type { z } from 'zod'
import type { settingsPatchSchema } from '@shared/ipc'
import type { KeyValueRepo } from '../storage/repositories'
import type { EventBus } from '../../lib/events'
import { DEFAULT_POLICY } from '../permissions/permissions'
import { UserError } from '../../lib/errors'

export const DEFAULT_OLLAMA_URL = 'http://localhost:11434'

export function defaultSettings(ollamaUrl = DEFAULT_OLLAMA_URL): AppSettings {
  return {
    theme: 'system',
    language: 'en',
    providers: [
      { id: 'ollama', kind: 'ollama', name: 'Ollama', baseUrl: ollamaUrl, enabled: true, allowProjectContext: true, hasApiKey: false }
    ],
    activeProviderId: 'ollama',
    modelPerMode: {},
    defaultModel: null,
    contextWindow: 16384,
    temperature: 0.2,
    permissions: { ...DEFAULT_POLICY },
    trustedCommands: [],
    offlineMode: false,
    telemetry: false,
    agent: { maxSteps: 30, maxToolRetries: 2, commandTimeoutSec: 600 },
    developerMode: false,
    projectsDir: null
  }
}

export interface SecretCipher {
  available(): boolean
  encrypt(plain: string): Uint8Array
  decrypt(data: Uint8Array): string
}

export class SettingsService {
  private cache: AppSettings

  constructor(
    private readonly kv: KeyValueRepo,
    private readonly bus: EventBus,
    private readonly cipher: SecretCipher,
    private readonly ollamaOverride?: string
  ) {
    const stored = kv.get<Partial<AppSettings>>('app') ?? {}
    const defaults = defaultSettings(ollamaOverride)
    this.cache = {
      ...defaults,
      ...stored,
      permissions: { ...defaults.permissions, ...(stored.permissions ?? {}) },
      agent: { ...defaults.agent, ...(stored.agent ?? {}) },
      telemetry: false
    }
    if (ollamaOverride) {
      // Test/dev override of the Ollama endpoint (KAIIDE_OLLAMA_URL).
      this.cache.providers = this.cache.providers.map((p) => (p.id === 'ollama' ? { ...p, baseUrl: ollamaOverride } : p))
    }
    if (!this.cache.providers.some((p) => p.id === 'ollama')) this.cache.providers.unshift(defaults.providers[0]!)
  }

  get(): AppSettings {
    return this.cache
  }

  update(patch: z.infer<typeof settingsPatchSchema>): AppSettings {
    const next: AppSettings = {
      ...this.cache,
      ...patch,
      permissions: { ...this.cache.permissions, ...(patch.permissions ?? {}) },
      agent: { ...this.cache.agent, ...(patch.agent ?? {}) },
      modelPerMode: patch.modelPerMode ? { ...this.cache.modelPerMode, ...patch.modelPerMode } : this.cache.modelPerMode,
      telemetry: false
    }
    if (patch.providers) {
      // hasApiKey is owned by the secret store, never by the renderer.
      next.providers = patch.providers.map((p) => ({ ...p, hasApiKey: this.kv.getSecret(`apikey:${p.id}`) !== undefined }))
      if (!next.providers.some((p) => p.id === 'ollama')) throw new UserError('The local Ollama provider cannot be removed')
    }
    if (!next.providers.some((p) => p.id === next.activeProviderId)) next.activeProviderId = 'ollama'
    this.cache = next
    this.kv.set('app', next)
    this.bus.emit({ type: 'settings:updated', settings: next })
    return next
  }

  setApiKey(providerId: string, apiKey: string): AppSettings {
    if (!this.cache.providers.some((p) => p.id === providerId)) throw new UserError('Unknown provider')
    if (apiKey === '') {
      this.kv.deleteSecret(`apikey:${providerId}`)
    } else {
      if (!this.cipher.available()) throw new UserError('This system has no secure credential storage, so KAIIDE will not save API keys.')
      this.kv.setSecret(`apikey:${providerId}`, this.cipher.encrypt(apiKey))
    }
    return this.update({ providers: this.cache.providers })
  }

  getApiKey(providerId: string): string | null {
    const data = this.kv.getSecret(`apikey:${providerId}`)
    if (!data || !this.cipher.available()) return null
    try {
      return this.cipher.decrypt(data)
    } catch {
      return null
    }
  }
}
