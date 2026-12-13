import type { ModelInfo, ProviderConfig, ProviderStatus, PullProgress } from '@shared/types'
import { newId } from '../../lib/ids'
import { registryLookup } from './registry'
import { type AiProvider, type ChatRequest, type ChatResult, ProviderError, readNdjson, type ToolCall } from './provider'

// Ollama integration through its local HTTP API (default http://localhost:11434).
// Endpoints used: /api/version, /api/tags, /api/show, /api/ps, /api/chat, /api/pull, /api/delete.

interface ShowInfo {
  capabilities: string[]
  contextLength: number | null
  family: string | null
}

export class OllamaProvider implements AiProvider {
  private showCache = new Map<string, ShowInfo>()

  constructor(public readonly config: ProviderConfig) {}

  private url(path: string): string {
    return this.config.baseUrl.replace(/\/+$/, '') + path
  }

  private async request(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
    const controller = new AbortController()
    const timer = init.timeoutMs ? setTimeout(() => controller.abort(new Error('timeout')), init.timeoutMs) : null
    const outer = init.signal
    const onAbort = (): void => controller.abort(outer?.reason)
    outer?.addEventListener('abort', onAbort, { once: true })
    try {
      const res = await fetch(this.url(path), { ...init, signal: controller.signal })
      if (!res.ok) {
        let detail = ''
        try {
          const body = (await res.json()) as { error?: string }
          detail = body.error ?? ''
        } catch {
          /* not json */
        }
        throw new ProviderError(detail || `Ollama returned HTTP ${res.status} for ${path}`, res.status === 404 ? 'model' : 'http')
      }
      return res
    } catch (err) {
      if (err instanceof ProviderError) throw err
      if (outer?.aborted) throw new ProviderError('Generation stopped', 'cancelled')
      const reason = (err as Error).message === 'timeout' || (controller.signal.reason as Error | undefined)?.message === 'timeout' ? 'timed out' : 'is not reachable'
      throw new ProviderError(`Ollama at ${this.config.baseUrl} ${reason}. Is Ollama running?`, 'unreachable')
    } finally {
      if (timer) clearTimeout(timer)
      outer?.removeEventListener('abort', onAbort)
    }
  }

  async status(): Promise<ProviderStatus> {
    try {
      const res = await this.request('/api/version', { timeoutMs: 2500 })
      const body = (await res.json()) as { version?: string }
      return { providerId: this.config.id, reachable: true, version: body.version ?? null, error: null, checkedAt: Date.now() }
    } catch (err) {
      return { providerId: this.config.id, reachable: false, version: null, error: (err as Error).message, checkedAt: Date.now() }
    }
  }

  async show(model: string): Promise<ShowInfo> {
    const cached = this.showCache.get(model)
    if (cached) return cached
    const res = await this.request('/api/show', { method: 'POST', body: JSON.stringify({ model }), timeoutMs: 10000 })
    const body = (await res.json()) as { capabilities?: string[]; model_info?: Record<string, unknown>; details?: { family?: string } }
    let contextLength: number | null = null
    for (const [k, v] of Object.entries(body.model_info ?? {})) {
      if (k.endsWith('.context_length') && typeof v === 'number') contextLength = v
    }
    const info = { capabilities: body.capabilities ?? [], contextLength, family: body.details?.family ?? null }
    this.showCache.set(model, info)
    return info
  }

  async listModels(): Promise<ModelInfo[]> {
    const res = await this.request('/api/tags', { timeoutMs: 5000 })
    const body = (await res.json()) as {
      models?: { name: string; model?: string; size?: number; details?: { family?: string; parameter_size?: string; quantization_level?: string } }[]
    }
    let running: { name: string; size_vram?: number }[] = []
    try {
      const ps = await this.request('/api/ps', { timeoutMs: 3000 })
      running = ((await ps.json()) as { models?: { name: string; size_vram?: number }[] }).models ?? []
    } catch {
      /* older Ollama without /api/ps */
    }
    const models: ModelInfo[] = []
    for (const m of body.models ?? []) {
      let show: ShowInfo | null = null
      try {
        show = await this.show(m.name)
      } catch {
        show = null
      }
      const reg = registryLookup(m.name)
      const live = show && show.capabilities.length > 0
      const caps = show?.capabilities ?? []
      const run = running.find((r) => r.name === m.name)
      models.push({
        id: `${this.config.id}:${m.name}`,
        ref: this.config.id === 'ollama' ? m.name : `${this.config.id}::${m.name}`,
        providerId: this.config.id,
        name: m.name,
        sizeBytes: m.size ?? null,
        family: show?.family ?? m.details?.family ?? null,
        parameterSize: m.details?.parameter_size ?? null,
        quantization: m.details?.quantization_level ?? null,
        contextLength: show?.contextLength ?? reg?.contextWindow ?? null,
        capabilities: live
          ? {
              tools: caps.includes('tools'),
              vision: caps.includes('vision'),
              embedding: caps.includes('embedding'),
              reasoning: caps.includes('thinking') || (reg?.reasoning ?? false),
              coding: (reg?.coding ?? 0) >= 2,
              source: 'live'
            }
          : {
              tools: reg?.tools ?? false,
              vision: reg?.vision ?? false,
              embedding: reg?.kind === 'embedding',
              reasoning: reg?.reasoning ?? false,
              coding: (reg?.coding ?? 0) >= 2,
              source: reg ? 'registry' : 'unknown'
            },
        loaded: Boolean(run),
        vramBytes: run?.size_vram ?? null
      })
    }
    return models
  }

  async chat(req: ChatRequest, onDelta?: (text: string) => void): Promise<ChatResult> {
    const body: Record<string, unknown> = {
      model: req.model,
      stream: true,
      messages: req.messages.map((m) => {
        const out: Record<string, unknown> = { role: m.role, content: m.content }
        if (m.images?.length) out.images = m.images
        if (m.toolCalls?.length) out.tool_calls = m.toolCalls.map((c) => ({ type: 'function', function: { name: c.name, arguments: c.arguments } }))
        if (m.role === 'tool' && m.toolName) out.tool_name = m.toolName
        return out
      }),
      options: {
        ...(req.numCtx ? { num_ctx: req.numCtx } : {}),
        ...(req.temperature !== undefined ? { temperature: req.temperature } : {})
      }
    }
    if (req.tools?.length) body.tools = req.tools.map((t) => ({ type: 'function', function: t }))
    if (req.format) body.format = req.format

    const res = await this.request('/api/chat', { method: 'POST', body: JSON.stringify(body), signal: req.signal })
    if (!res.body) throw new ProviderError('Ollama returned an empty response', 'protocol')
    let content = ''
    const toolCalls: ToolCall[] = []
    let evalCount = 0
    let evalDuration = 0
    let doneReason: string | null = null
    try {
      for await (const chunk of readNdjson(res.body)) {
        if (typeof chunk.error === 'string') throw new ProviderError(chunk.error, 'model')
        const msg = chunk.message as { content?: string; tool_calls?: { id?: string; function?: { name?: string; arguments?: unknown } }[] } | undefined
        if (msg?.content) {
          content += msg.content
          onDelta?.(msg.content)
        }
        for (const call of msg?.tool_calls ?? []) {
          let args = call.function?.arguments
          if (typeof args === 'string') {
            try {
              args = JSON.parse(args)
            } catch {
              args = {}
            }
          }
          toolCalls.push({ id: call.id ?? newId(), name: call.function?.name ?? '', arguments: (args as Record<string, unknown>) ?? {} })
        }
        if (chunk.done) {
          evalCount = Number(chunk.eval_count ?? 0)
          evalDuration = Number(chunk.eval_duration ?? 0)
          doneReason = typeof chunk.done_reason === 'string' ? chunk.done_reason : null
        }
      }
    } catch (err) {
      if (req.signal?.aborted) throw new ProviderError('Generation stopped', 'cancelled')
      throw err
    }
    return {
      content,
      toolCalls,
      evalCount,
      tokensPerSecond: evalDuration > 0 ? evalCount / (evalDuration / 1e9) : null,
      doneReason
    }
  }

  async pull(model: string, onProgress: (p: PullProgress) => void, signal: AbortSignal): Promise<void> {
    const res = await this.request('/api/pull', { method: 'POST', body: JSON.stringify({ model, stream: true }), signal })
    if (!res.body) throw new ProviderError('Empty pull response', 'protocol')
    try {
      for await (const chunk of readNdjson(res.body)) {
        if (typeof chunk.error === 'string') {
          onProgress({ model, status: 'error', completed: null, total: null, done: true, error: chunk.error })
          throw new ProviderError(chunk.error, 'model')
        }
        const status = String(chunk.status ?? '')
        onProgress({
          model,
          status,
          completed: typeof chunk.completed === 'number' ? chunk.completed : null,
          total: typeof chunk.total === 'number' ? chunk.total : null,
          done: status === 'success',
          error: null
        })
      }
    } catch (err) {
      if (signal.aborted) throw new ProviderError('Download cancelled', 'cancelled')
      throw err
    }
    this.showCache.delete(model)
  }

  async remove(model: string): Promise<void> {
    await this.request('/api/delete', { method: 'DELETE', body: JSON.stringify({ model }), timeoutMs: 30000 })
    this.showCache.delete(model)
  }
}
