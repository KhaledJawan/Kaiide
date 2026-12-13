import type { ModelInfo, ProviderConfig, ProviderStatus } from '@shared/types'
import { newId } from '../../lib/ids'
import { registryLookup } from './registry'
import { type AiProvider, type ChatRequest, type ChatResult, ProviderError, readSse, type ToolCall } from './provider'

// Optional provider for OpenAI-compatible servers: LM Studio, llama.cpp server, vLLM,
// remote personal servers or a cloud endpoint the user adds. Also used for the built-in OpenAI
// (ChatGPT models) and Google Gemini cloud providers. Never required.

/** Model ids that are not chat models (audio, images, embeddings, moderation...). */
const NON_CHAT = /(embed|audio|realtime|transcribe|tts|image|dall-e|whisper|moderation|search|instruct|davinci|babbage|codex|live|aqa|imagen|veo)/i

/** Which listed models to offer, per cloud provider. Other providers list everything. */
function isChatModel(kind: ProviderConfig['kind'], id: string): boolean {
  if (kind === 'openai') return /^(gpt-|o\d|chatgpt)/i.test(id) && !NON_CHAT.test(id)
  if (kind === 'gemini') return /gemini/i.test(id) && !NON_CHAT.test(id)
  return true
}

export class OpenAICompatibleProvider implements AiProvider {
  constructor(
    public readonly config: ProviderConfig,
    private readonly getApiKey: () => string | null
  ) {}

  private get cloud(): boolean {
    return this.config.kind === 'openai' || this.config.kind === 'gemini'
  }

  private headers(): Record<string, string> {
    const key = this.getApiKey()
    if (this.cloud && !key) throw new ProviderError(`Add your ${this.config.name} API key in Settings > AI models first.`, 'model')
    return { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }
  }

  private url(path: string): string {
    return this.config.baseUrl.replace(/\/+$/, '') + path
  }

  async status(): Promise<ProviderStatus> {
    try {
      const res = await fetch(this.url('/models'), { headers: this.headers(), signal: AbortSignal.timeout(8000) })
      if (res.status === 401 || res.status === 403) throw new Error('the API key was rejected')
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return { providerId: this.config.id, reachable: true, version: null, error: null, checkedAt: Date.now() }
    } catch (err) {
      return { providerId: this.config.id, reachable: false, version: null, error: `${this.config.baseUrl} is not reachable (${(err as Error).message})`, checkedAt: Date.now() }
    }
  }

  async listModels(): Promise<ModelInfo[]> {
    const res = await fetch(this.url('/models'), { headers: this.headers(), signal: AbortSignal.timeout(8000) })
    if (!res.ok) throw new ProviderError(`Model list failed: HTTP ${res.status}`, 'http')
    const body = (await res.json()) as { data?: { id: string }[] }
    const ids = (body.data ?? []).map((m) => m.id.replace(/^models\//, '')).filter((id) => isChatModel(this.config.kind, id))
    return [...new Set(ids)].sort().map((name) => {
      const reg = registryLookup(name)
      return {
        id: `${this.config.id}:${name}`,
        ref: `${this.config.id}::${name}`,
        providerId: this.config.id,
        name,
        sizeBytes: null,
        family: null,
        parameterSize: null,
        quantization: null,
        contextLength: reg?.contextWindow ?? null,
        capabilities: {
          tools: reg?.tools ?? true,
          vision: reg?.vision ?? false,
          embedding: reg?.kind === 'embedding',
          reasoning: reg?.reasoning ?? false,
          coding: (reg?.coding ?? 2) >= 2,
          source: reg ? 'registry' : 'unknown'
        },
        loaded: false,
        vramBytes: null
      }
    })
  }

  async chat(req: ChatRequest, onDelta?: (text: string) => void): Promise<ChatResult> {
    const messages = req.messages.map((m) => {
      if (m.role === 'tool') return { role: 'tool', content: m.content, tool_call_id: m.toolCallId ?? m.toolName }
      if (m.role === 'assistant' && m.toolCalls?.length) {
        return {
          role: 'assistant',
          content: m.content || null,
          tool_calls: m.toolCalls.map((c) => ({
            id: c.id,
            type: 'function',
            function: { name: c.name, arguments: JSON.stringify(c.arguments) },
            // Gemini returns thought signatures here and needs them back unchanged.
            ...(c.extra !== undefined ? { extra_content: c.extra } : {})
          }))
        }
      }
      if (m.images?.length) {
        return {
          role: m.role,
          content: [{ type: 'text', text: m.content }, ...m.images.map((img) => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${img}` } }))]
        }
      }
      return { role: m.role, content: m.content }
    })
    // Cloud reasoning models reject non-default temperatures, so it is only sent to other servers.
    const body: Record<string, unknown> = { model: req.model, messages, stream: true, ...(this.cloud ? {} : { temperature: req.temperature }) }
    if (req.tools?.length) body.tools = req.tools.map((t) => ({ type: 'function', function: t }))
    if (req.format) body.response_format = { type: 'json_schema', json_schema: { name: 'result', schema: req.format } }

    let res: Response
    try {
      res = await fetch(this.url('/chat/completions'), { method: 'POST', headers: this.headers(), body: JSON.stringify(body), signal: req.signal })
    } catch {
      if (req.signal?.aborted) throw new ProviderError('Generation stopped', 'cancelled')
      throw new ProviderError(`${this.config.name} at ${this.config.baseUrl} is not reachable`, 'unreachable')
    }
    if (!res.ok || !res.body) {
      const detail = await res.text().catch(() => '')
      const msg = /"message"\s*:\s*"([^"]{1,300})"/.exec(detail)?.[1]
      throw new ProviderError(`${this.config.name} returned HTTP ${res.status}${msg ? `: ${msg}` : ''}`, 'http')
    }

    let content = ''
    const partial = new Map<number, { id: string; name: string; args: string; extra?: unknown }>()
    let tokens = 0
    const started = Date.now()
    let doneReason: string | null = null
    try {
      for await (const data of readSse(res.body)) {
        if (data === '[DONE]') break
        const chunk = JSON.parse(data) as {
          choices?: { delta?: { content?: string; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string }; extra_content?: unknown }[] }; finish_reason?: string }[]
          usage?: { completion_tokens?: number }
        }
        const choice = chunk.choices?.[0]
        if (choice?.delta?.content) {
          content += choice.delta.content
          tokens += 1
          onDelta?.(choice.delta.content)
        }
        for (const [i, tc] of (choice?.delta?.tool_calls ?? []).entries()) {
          const index = tc.index ?? partial.size + i
          const cur = partial.get(index) ?? { id: tc.id || newId(), name: '', args: '' }
          if (tc.function?.name) cur.name += tc.function.name
          if (tc.function?.arguments) cur.args += tc.function.arguments
          if (tc.extra_content !== undefined) cur.extra = tc.extra_content
          partial.set(index, cur)
        }
        if (choice?.finish_reason) doneReason = choice.finish_reason
        if (chunk.usage?.completion_tokens) tokens = chunk.usage.completion_tokens
      }
    } catch (err) {
      if (req.signal?.aborted) throw new ProviderError('Generation stopped', 'cancelled')
      throw err
    }
    const toolCalls: ToolCall[] = [...partial.values()].map((p) => {
      let args: Record<string, unknown> = {}
      try {
        args = p.args ? (JSON.parse(p.args) as Record<string, unknown>) : {}
      } catch {
        args = {}
      }
      return { id: p.id, name: p.name, arguments: args, ...(p.extra !== undefined ? { extra: p.extra } : {}) }
    })
    const secs = (Date.now() - started) / 1000
    return { content, toolCalls, evalCount: tokens, tokensPerSecond: secs > 0 && tokens > 0 ? tokens / secs : null, doneReason }
  }
}
