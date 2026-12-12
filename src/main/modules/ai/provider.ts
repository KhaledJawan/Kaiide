import type { ModelInfo, ProviderConfig, ProviderStatus } from '@shared/types'

export interface ToolCall {
  id: string
  name: string
  arguments: Record<string, unknown>
  /** Provider-specific data that must be sent back unchanged (e.g. Gemini thought signatures). */
  extra?: unknown
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  /** base64 images for vision-capable models */
  images?: string[]
  toolCalls?: ToolCall[]
  toolName?: string
  toolCallId?: string
  /** The provider's raw assistant content (e.g. Claude thinking blocks), replayed unchanged within a run. */
  providerData?: unknown
}

export interface ToolSpec {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export interface ChatRequest {
  model: string
  messages: LlmMessage[]
  tools?: ToolSpec[]
  /** JSON schema for structured output */
  format?: Record<string, unknown>
  numCtx?: number
  temperature?: number
  signal?: AbortSignal
}

export interface ChatResult {
  content: string
  toolCalls: ToolCall[]
  evalCount: number
  tokensPerSecond: number | null
  doneReason: string | null
  /** Raw assistant content to replay on the next request of the same run. */
  providerData?: unknown
}

export interface AiProvider {
  readonly config: ProviderConfig
  status(): Promise<ProviderStatus>
  listModels(): Promise<ModelInfo[]>
  chat(req: ChatRequest, onDelta?: (text: string) => void): Promise<ChatResult>
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly kind: 'unreachable' | 'http' | 'model' | 'cancelled' | 'protocol'
  ) {
    super(message)
    this.name = 'ProviderError'
  }
}

export function isLoopback(url: string): boolean {
  try {
    const host = new URL(url).hostname
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]'
  } catch {
    return false
  }
}

/** Read a fetch body as newline-delimited JSON objects. */
export async function* readNdjson(body: ReadableStream<Uint8Array>): AsyncGenerator<Record<string, unknown>> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let nl: number
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim()
      buffer = buffer.slice(nl + 1)
      if (!line) continue
      try {
        yield JSON.parse(line) as Record<string, unknown>
      } catch {
        throw new ProviderError(`Unexpected response line: ${line.slice(0, 200)}`, 'protocol')
      }
    }
  }
  const tail = buffer.trim()
  if (tail) yield JSON.parse(tail) as Record<string, unknown>
}

/** Read a Server-Sent Events body, yielding the data payloads. */
export async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let sep: number
    while ((sep = buffer.search(/\r?\n\r?\n/)) >= 0) {
      const chunk = buffer.slice(0, sep)
      buffer = buffer.slice(sep).replace(/^\r?\n\r?\n/, '')
      const data = chunk
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trimStart())
        .join('\n')
      if (data) yield data
    }
  }
}
