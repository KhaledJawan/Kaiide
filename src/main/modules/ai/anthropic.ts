import Anthropic from '@anthropic-ai/sdk'
import type { BetaContentBlockParam, BetaMessageParam, BetaToolResultBlockParam, BetaToolUnion } from '@anthropic-ai/sdk/resources/beta/messages/messages'
import type { ModelInfo, ProviderConfig, ProviderStatus } from '@shared/types'
import { type AiProvider, type ChatRequest, type ChatResult, type LlmMessage, ProviderError, type ToolCall } from './provider'

// Claude through the official Anthropic SDK. Optional: used only when the user adds an API key
// and chooses a Claude model. Runs in the main process; the key never reaches the renderer.

/** Models that accept output_config.effort. Older ones reject it, so it is sent only here. */
const EFFORT_MODELS = /^claude-(opus-5|sonnet-5|haiku-5|fable-|mythos-|opus-4-[6-9]|sonnet-4-6)/
/** Models with server-side refusal fallbacks ("default" routes by refusal category). */
const FALLBACK_MODELS = /^claude-(opus-5|sonnet-5-5|fable-5|mythos-5)/

export class AnthropicProvider implements AiProvider {
  private client: Anthropic | null = null
  private clientKey: string | null = null

  constructor(
    public readonly config: ProviderConfig,
    private readonly getApiKey: () => string | null
  ) {}

  private sdk(): Anthropic {
    const key = this.getApiKey()
    if (!key) throw new ProviderError('Add your Anthropic API key in Settings > AI models first.', 'model')
    if (!this.client || this.clientKey !== key) {
      // Explicit key only: do not pick up credentials from the environment or a CLI profile.
      this.client = new Anthropic({ apiKey: key, authToken: null, baseURL: this.config.baseUrl, maxRetries: 2 })
      this.clientKey = key
    }
    return this.client
  }

  async status(): Promise<ProviderStatus> {
    const base = { providerId: this.config.id, version: null, checkedAt: Date.now() }
    try {
      await this.sdk().models.list({ limit: 1 })
      return { ...base, reachable: true, error: null }
    } catch (err) {
      return { ...base, reachable: false, error: describe(err) }
    }
  }

  async listModels(): Promise<ModelInfo[]> {
    const out: ModelInfo[] = []
    try {
      for await (const m of this.sdk().models.list({ limit: 100 })) {
        const raw = m as unknown as { id: string; max_input_tokens?: number | null }
        out.push({
          id: `${this.config.id}:${raw.id}`,
          ref: `${this.config.id}::${raw.id}`,
          providerId: this.config.id,
          name: raw.id,
          sizeBytes: null,
          family: 'claude',
          parameterSize: null,
          quantization: null,
          contextLength: raw.max_input_tokens ?? null,
          capabilities: { tools: true, vision: true, embedding: false, reasoning: true, coding: true, source: 'live' },
          loaded: false,
          vramBytes: null
        })
      }
    } catch (err) {
      throw new ProviderError(describe(err), 'http')
    }
    return out
  }

  async chat(req: ChatRequest, onDelta?: (text: string) => void): Promise<ChatResult> {
    const system = req.messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n')
    const messages = toAnthropicMessages(req.messages.filter((m) => m.role !== 'system'))
    const tools = req.tools?.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: { type: 'object', ...t.parameters },
      // Stream large tool inputs (file contents) as they are generated. KAIIDE validates every
      // tool input with zod before running it, so a truncated input is rejected, never run.
      eager_input_streaming: true
    })) as BetaToolUnion[] | undefined
    const useFallbacks = FALLBACK_MODELS.test(req.model)
    const outputConfig: Record<string, unknown> = {}
    if (EFFORT_MODELS.test(req.model)) outputConfig.effort = 'high'
    if (req.format) outputConfig.format = { type: 'json_schema', schema: strictSchema(req.format) }

    const params = {
      model: req.model,
      max_tokens: 32000,
      ...(system ? { system } : {}),
      messages,
      ...(tools?.length ? { tools } : {}),
      ...(Object.keys(outputConfig).length ? { output_config: outputConfig } : {}),
      ...(useFallbacks ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
    } as Parameters<Anthropic['beta']['messages']['stream']>[0]

    const started = Date.now()
    let final
    try {
      const stream = this.sdk().beta.messages.stream(params, { signal: req.signal })
      stream.on('text', (delta) => onDelta?.(delta))
      final = await stream.finalMessage()
    } catch (err) {
      if (req.signal?.aborted || err instanceof Anthropic.APIUserAbortError) throw new ProviderError('Generation stopped', 'cancelled')
      throw new ProviderError(describe(err), err instanceof Anthropic.APIConnectionError ? 'unreachable' : 'http')
    }

    if (final.stop_reason === 'refusal') {
      const details = (final as unknown as { stop_details?: { explanation?: string | null } | null }).stop_details
      throw new ProviderError(`Claude declined this request${details?.explanation ? `: ${details.explanation}` : '.'}`, 'model')
    }

    let content = ''
    const toolCalls: ToolCall[] = []
    for (const block of final.content) {
      if (block.type === 'text') content += block.text
      else if (block.type === 'tool_use') {
        const input = block.input && typeof block.input === 'object' ? (block.input as Record<string, unknown>) : {}
        toolCalls.push({ id: block.id, name: block.name, arguments: input })
      }
    }
    // A response cut off at max_tokens can carry a partial tool input: never run it.
    if (final.stop_reason === 'max_tokens' && toolCalls.length) {
      throw new ProviderError('Claude ran out of output space in the middle of an action. Ask for a smaller step.', 'model')
    }
    const tokens = final.usage.output_tokens
    const secs = (Date.now() - started) / 1000
    return {
      content,
      toolCalls,
      evalCount: tokens,
      tokensPerSecond: secs > 0 && tokens > 0 ? tokens / secs : null,
      doneReason: final.stop_reason ?? null,
      providerData: final.content
    }
  }
}

/**
 * Convert KAIIDE's message list. Consecutive tool results go back in one user message, and an
 * assistant turn produced by Claude in this run is replayed exactly as received (thinking blocks
 * included), which keeps the history append-only.
 */
export function toAnthropicMessages(messages: LlmMessage[]): BetaMessageParam[] {
  const out: BetaMessageParam[] = []
  for (const m of messages) {
    if (m.role === 'tool') {
      const block: BetaToolResultBlockParam = { type: 'tool_result', tool_use_id: m.toolCallId ?? m.toolName ?? 'tool', content: m.content }
      const last = out[out.length - 1]
      if (last && last.role === 'user' && Array.isArray(last.content) && last.content.every((b) => b.type === 'tool_result')) {
        ;(last.content as BetaContentBlockParam[]).push(block)
      } else out.push({ role: 'user', content: [block] })
      continue
    }
    if (m.role === 'assistant') {
      if (Array.isArray(m.providerData)) {
        out.push({ role: 'assistant', content: m.providerData as BetaContentBlockParam[] })
        continue
      }
      const blocks: BetaContentBlockParam[] = []
      if (m.content) blocks.push({ type: 'text', text: m.content })
      for (const c of m.toolCalls ?? []) blocks.push({ type: 'tool_use', id: c.id, name: c.name, input: c.arguments })
      out.push({ role: 'assistant', content: blocks.length ? blocks : [{ type: 'text', text: '(no reply)' }] })
      continue
    }
    const blocks: BetaContentBlockParam[] = (m.images ?? []).map((data) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data } }))
    blocks.push({ type: 'text', text: m.content || ' ' })
    out.push({ role: 'user', content: blocks })
  }
  return out
}

/** Constraints structured outputs may not accept. KAIIDE validates the result with zod anyway. */
const DROP_KEYS = new Set(['$schema', 'minLength', 'maxLength', 'maxItems', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'pattern', 'format'])

/** Structured outputs need closed objects; KAIIDE's zod schemas are converted to that shape. */
export function strictSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk)
    if (!node || typeof node !== 'object') return node
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(node)) {
      if (DROP_KEYS.has(k) && typeof v !== 'object') continue
      out[k] = walk(v)
    }
    if (out.type === 'object') {
      out.additionalProperties = false
      if (out.properties && typeof out.properties === 'object' && !out.required) out.required = Object.keys(out.properties)
    }
    return out
  }
  return walk(schema) as Record<string, unknown>
}

function describe(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return 'Anthropic rejected the API key. Check it in Settings > AI models.'
  if (err instanceof Anthropic.PermissionDeniedError) return 'This Anthropic API key is not allowed to use that model.'
  if (err instanceof Anthropic.NotFoundError) return 'Anthropic does not know that model. Choose another one.'
  if (err instanceof Anthropic.RateLimitError) return 'Anthropic rate limit reached. Wait a moment and try again.'
  if (err instanceof Anthropic.APIConnectionError) return 'Could not reach Anthropic. Check your internet connection.'
  if (err instanceof Anthropic.APIError) return `Anthropic returned an error (${err.status ?? 'unknown'}): ${err.message}`
  if (err instanceof ProviderError) return err.message
  return (err as Error)?.message ?? String(err)
}
