import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

// Test double for the Ollama HTTP API. It implements the endpoints KAIIDE uses and replies to
// /api/chat with responses produced by a test-supplied script, streamed as NDJSON exactly like
// Ollama. It is only used by automated tests; the app never ships or falls back to it.

export interface FakeReply {
  content?: string
  toolCalls?: { name: string; arguments: Record<string, unknown> }[]
}

export interface ChatRequestBody {
  model: string
  messages: { role: string; content: string; tool_name?: string; tool_calls?: unknown[] }[]
  tools?: unknown[]
  format?: unknown
}

export interface FakeOllama {
  url: string
  requests: ChatRequestBody[]
  pulls: string[]
  close(): Promise<void>
}

export async function startFakeOllama(
  script: (req: ChatRequestBody, index: number) => FakeReply,
  opts: { models?: { name: string; tools: boolean }[]; port?: number } = {}
): Promise<FakeOllama> {
  const models = opts.models ?? [{ name: 'qwen2.5-coder:7b', tools: true }]
  const requests: ChatRequestBody[] = []
  const pulls: string[] = []
  const server: Server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const json = body ? JSON.parse(body) : {}
      const send = (obj: unknown): void => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(obj))
      }
      switch (req.url) {
        case '/api/version':
          return send({ version: '0.0.0-test' })
        case '/api/tags':
          return send({ models: models.map((m) => ({ name: m.name, model: m.name, size: 4_700_000_000, details: { family: 'qwen2', parameter_size: '7.6B', quantization_level: 'Q4_K_M' } })) })
        case '/api/ps':
          return send({ models: [] })
        case '/api/show': {
          const m = models.find((x) => x.name === json.model)
          if (!m) {
            res.writeHead(404, { 'content-type': 'application/json' })
            return res.end(JSON.stringify({ error: `model '${json.model}' not found` }))
          }
          return send({ capabilities: m.tools ? ['completion', 'tools'] : ['completion'], model_info: { 'qwen2.context_length': 32768 }, details: { family: 'qwen2' } })
        }
        case '/api/pull': {
          pulls.push(json.model)
          res.writeHead(200, { 'content-type': 'application/x-ndjson' })
          res.write(JSON.stringify({ status: 'pulling manifest' }) + '\n')
          res.write(JSON.stringify({ status: 'downloading', total: 100, completed: 50 }) + '\n')
          res.end(JSON.stringify({ status: 'success' }) + '\n')
          return
        }
        case '/api/chat': {
          const reqBody = json as ChatRequestBody
          requests.push(reqBody)
          const reply = script(reqBody, requests.length - 1)
          res.writeHead(200, { 'content-type': 'application/x-ndjson' })
          const text = reply.content ?? ''
          // Stream content in small pieces like a real model.
          const pieces = text.match(/.{1,12}/gs) ?? []
          for (const p of pieces) res.write(JSON.stringify({ model: reqBody.model, message: { role: 'assistant', content: p }, done: false }) + '\n')
          if (reply.toolCalls?.length) {
            res.write(
              JSON.stringify({
                model: reqBody.model,
                message: { role: 'assistant', content: '', tool_calls: reply.toolCalls.map((c, i) => ({ type: 'function', function: { index: i, name: c.name, arguments: c.arguments } })) },
                done: false
              }) + '\n'
            )
          }
          res.end(JSON.stringify({ model: reqBody.model, message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', eval_count: 42, eval_duration: 1_000_000_000 }) + '\n')
          return
        }
        default:
          res.writeHead(404)
          res.end()
      }
    })
  })
  await new Promise<void>((r) => server.listen(opts.port ?? 0, '127.0.0.1', () => r()))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    pulls,
    close: () => new Promise((r) => server.close(() => r()))
  }
}

/** Last tool result for a given tool in a chat request (native tool protocol). */
export function lastToolResult(req: ChatRequestBody, tool: string): string | null {
  const m = [...req.messages].reverse().find((x) => x.role === 'tool' && x.tool_name === tool)
  return m?.content ?? null
}
