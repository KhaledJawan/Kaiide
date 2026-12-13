import { describe, expect, it } from 'vitest'
import { EventBus } from '../../src/main/lib/events'
import { AiManager } from '../../src/main/modules/ai/manager'
import { strictSchema, toAnthropicMessages } from '../../src/main/modules/ai/anthropic'
import { SettingsService } from '../../src/main/modules/settings/settings'
import { Database } from '../../src/main/modules/storage/db'
import { KeyValueRepo } from '../../src/main/modules/storage/repositories'

// A reversible stand-in for the OS keychain (Electron safeStorage).
const cipher = {
  available: () => true,
  encrypt: (s: string) => new TextEncoder().encode(`enc:${s}`),
  decrypt: (d: Uint8Array) => new TextDecoder().decode(d).replace(/^enc:/, '')
}

function setup(): { settings: SettingsService; ai: AiManager } {
  const bus = new EventBus()
  const settings = new SettingsService(new KeyValueRepo(new Database(':memory:')), bus, cipher)
  return { settings, ai: new AiManager(settings, bus) }
}

describe('cloud provider settings', () => {
  it('ships ChatGPT, Claude and Gemini switched off, with local Ollama as the default', () => {
    const { settings } = setup()
    const s = settings.get()
    expect(s.activeProviderId).toBe('ollama')
    expect(s.providers.map((p) => [p.id, p.enabled])).toEqual([
      ['ollama', true],
      ['openai', false],
      ['anthropic', false],
      ['gemini', false]
    ])
  })

  it('turns a provider on when its key is saved and off when removed; the key is encrypted', () => {
    const { settings } = setup()
    settings.setApiKey('anthropic', 'sk-ant-123')
    const p = settings.get().providers.find((x) => x.id === 'anthropic')!
    expect(p).toMatchObject({ enabled: true, hasApiKey: true, allowProjectContext: false })
    expect(settings.getApiKey('anthropic')).toBe('sk-ant-123')
    expect(JSON.stringify(settings.get())).not.toContain('sk-ant-123')
    settings.setApiKey('anthropic', '')
    expect(settings.get().providers.find((x) => x.id === 'anthropic')).toMatchObject({ enabled: false, hasApiKey: false })
  })

  it('never lets a settings change point a built-in provider (and its key) at another server', () => {
    const { settings } = setup()
    settings.setApiKey('openai', 'sk-openai')
    const providers = settings.get().providers.map((p) => (p.id === 'openai' ? { ...p, baseUrl: 'https://evil.example/v1', kind: 'openai-compatible' as const } : p))
    settings.update({ providers })
    expect(settings.get().providers.find((p) => p.id === 'openai')).toMatchObject({ baseUrl: 'https://api.openai.com/v1', kind: 'openai' })
    // Removing a built-in brings it back; a key cannot be used without being saved.
    settings.update({ providers: settings.get().providers.filter((p) => p.id !== 'gemini') })
    expect(settings.get().providers.some((p) => p.id === 'gemini')).toBe(true)
    settings.update({ providers: settings.get().providers.map((p) => (p.id === 'gemini' ? { ...p, enabled: true } : p)) })
    expect(settings.get().providers.find((p) => p.id === 'gemini')!.enabled).toBe(false)
  })

  it('resolves "provider::model" refs and blocks project files until the user allows them', () => {
    const { settings, ai } = setup()
    settings.setApiKey('anthropic', 'sk-ant')
    const { provider, model } = ai.resolveModel('anthropic::claude-opus-5-5')
    expect(provider.config.id).toBe('anthropic')
    expect(model).toBe('claude-opus-5-5')
    expect(() => ai.assertMaySendProjectContext(provider)).toThrow(/Allow it to receive project files/)
    settings.update({ providers: settings.get().providers.map((p) => (p.id === 'anthropic' ? { ...p, allowProjectContext: true } : p)) })
    expect(() => ai.assertMaySendProjectContext(ai.resolveModel('anthropic::claude-opus-5-5').provider)).not.toThrow()
    settings.update({ offlineMode: true })
    expect(() => ai.assertMaySendProjectContext(ai.resolveModel('anthropic::claude-opus-5-5').provider)).toThrow(/Offline mode/)
    // Bare names stay local.
    expect(ai.resolveModel('qwen2.5-coder:7b').provider.config.id).toBe('ollama')
  })

  it('reports a turned-off provider instead of silently using another one', () => {
    const { ai } = setup()
    expect(() => ai.resolveModel('gemini::gemini-3.8-flash')).toThrow(/turned off/)
  })
})

describe('Claude message conversion', () => {
  it('groups parallel tool results into one user message', () => {
    const out = toAnthropicMessages([
      { role: 'user', content: 'go' },
      { role: 'assistant', content: '', toolCalls: [{ id: 'a', name: 'read_file', arguments: {} }, { id: 'b', name: 'read_file', arguments: {} }] },
      { role: 'tool', content: '1', toolCallId: 'a' },
      { role: 'tool', content: '2', toolCallId: 'b' }
    ])
    expect(out).toHaveLength(3)
    expect(out[2]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: '1' }, { type: 'tool_result', tool_use_id: 'b', content: '2' }] })
  })

  it('closes object schemas for structured output', () => {
    const s = strictSchema({ $schema: 'x', type: 'object', properties: { a: { type: 'object', properties: { b: { type: 'string' } } } } })
    expect(s).toEqual({ type: 'object', additionalProperties: false, required: ['a'], properties: { a: { type: 'object', additionalProperties: false, required: ['b'], properties: { b: { type: 'string' } } } } })
  })
})
