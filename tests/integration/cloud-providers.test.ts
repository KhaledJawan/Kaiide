import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { AnthropicProvider } from '../../src/main/modules/ai/anthropic'
import { OpenAICompatibleProvider } from '../../src/main/modules/ai/openai-compatible'
import type { LlmMessage } from '../../src/main/modules/ai/provider'
import type { ProviderConfig } from '../../src/shared/types'

// Scripted HTTP doubles for the cloud APIs. They check the request shape KAIIDE sends and
// stream back the documented event formats; no real account or network is used.

let server: Server | null = null
const bodies: Record<string, unknown>[] = []
const headers: IncomingMessage['headers'][] = []

afterEach(async () => {
  bodies.length = 0
  headers.length = 0
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()))
  server = null
})

async function listen(handler: (req: IncomingMessage, body: Record<string, unknown>, res: import('node:http').ServerResponse) => void): Promise<string> {
  server = createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
      if (req.method === 'POST') {
        bodies.push(body)
        headers.push(req.headers)
      }
      handler(req, body, res)
    })
  })
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()))
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`
}

function sse(res: import('node:http').ServerResponse, events: [string | null, unknown][]): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const [name, data] of events) res.write(`${name ? `event: ${name}\n` : ''}data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`)
  res.end()
}

const cfg = (kind: ProviderConfig['kind'], baseUrl: string): ProviderConfig => ({ id: kind, kind, name: kind, baseUrl, enabled: true, allowProjectContext: true, hasApiKey: true })

describe('Anthropic provider', () => {
  it('streams text, returns tool calls and replays the raw turn unchanged', async () => {
    const url = await listen((req, _body, res) => {
      if (req.url?.startsWith('/v1/models')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: [{ type: 'model', id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-01-01T00:00:00Z', max_input_tokens: 1000000 }], has_more: false, first_id: 'claude-opus-5-5', last_id: 'claude-opus-5-5' }))
        return
      }
      const msg = { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } }
      sse(res, [
        ['message_start', { type: 'message_start', message: msg }],
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig-abc' } }],
        ['content_block_stop', { type: 'content_block_stop', index: 0 }],
        ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Reading ' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'the file.' } }],
        ['content_block_stop', { type: 'content_block_stop', index: 1 }],
        ['content_block_start', { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: {} } }],
        ['content_block_delta', { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"path":"ind' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: 'ex.html"}' } }],
        ['content_block_stop', { type: 'content_block_stop', index: 2 }],
        ['message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 42 } }],
        ['message_stop', { type: 'message_stop' }]
      ])
    })
    const p = new AnthropicProvider(cfg('anthropic', url), () => 'sk-test')
    expect((await p.status()).reachable).toBe(true)
    expect((await p.listModels()).map((m) => m.ref)).toEqual(['anthropic::claude-opus-5-5'])

    const deltas: string[] = []
    const messages: LlmMessage[] = [
      { role: 'system', content: 'You are KAIIDE.' },
      { role: 'user', content: 'Fix the title' }
    ]
    const tools = [{ name: 'read_file', description: 'Read a file', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } }]
    const r = await p.chat({ model: 'claude-opus-5-5', messages, tools, temperature: 0.2 }, (d) => deltas.push(d))
    expect(deltas.join('')).toBe('Reading the file.')
    expect(r.toolCalls).toEqual([{ id: 'toolu_1', name: 'read_file', arguments: { path: 'index.html' } }])
    expect(r.evalCount).toBe(42)

    const sent = bodies[0]!
    // The SDK decides the header (x-api-key or bearer); the key must be the one KAIIDE stored.
    expect(headers[0]!['x-api-key'] ?? headers[0]!.authorization).toMatch(/^(Bearer )?sk-test$/)
    expect(sent.system).toBe('You are KAIIDE.')
    expect(sent.temperature).toBeUndefined()
    expect(sent.output_config).toEqual({ effort: 'high' })
    expect(sent.fallbacks).toBe('default')
    expect((sent.tools as { eager_input_streaming?: boolean }[])[0]!.eager_input_streaming).toBe(true)

    // Next request of the same run: the assistant turn goes back exactly as received.
    messages.push({ role: 'assistant', content: r.content, toolCalls: r.toolCalls, providerData: r.providerData })
    messages.push({ role: 'tool', content: '<title>Old</title>', toolName: 'read_file', toolCallId: 'toolu_1' })
    await p.chat({ model: 'claude-opus-5-5', messages, tools })
    const second = bodies[1]!.messages as { role: string; content: { type: string; signature?: string; tool_use_id?: string }[] }[]
    expect(second[1]!.content.map((b) => b.type)).toEqual(['thinking', 'text', 'tool_use'])
    expect(second[1]!.content[0]!.signature).toBe('sig-abc')
    expect(second[2]).toMatchObject({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1' }] })
  })

  it('reports a rejected key in plain words', async () => {
    const url = await listen((_req, _b, res) => {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }))
    })
    const st = await new AnthropicProvider(cfg('anthropic', url), () => 'bad').status()
    expect(st.reachable).toBe(false)
    expect(st.error).toMatch(/rejected the API key/)
  })

  it('refuses to call without a key', async () => {
    await expect(new AnthropicProvider(cfg('anthropic', 'http://127.0.0.1:9'), () => null).chat({ model: 'claude-opus-5-5', messages: [{ role: 'user', content: 'hi' }] })).rejects.toThrow(/API key/)
  })
})

describe('OpenAI and Gemini providers', () => {
  it('lists only chat models and does not send temperature to cloud reasoning models', async () => {
    const url = await listen((req, _b, res) => {
      if (req.url === '/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: [{ id: 'gpt-6.2-sol' }, { id: 'text-embedding-3-large' }, { id: 'gpt-realtime' }, { id: 'whisper-1' }, { id: 'o4-mini' }] }))
        return
      }
      sse(res, [[null, { choices: [{ delta: { content: 'Hello' } }] }], [null, { choices: [{ delta: {}, finish_reason: 'stop' }] }], [null, '[DONE]']])
    })
    const p = new OpenAICompatibleProvider(cfg('openai', url), () => 'sk-openai')
    expect((await p.listModels()).map((m) => m.ref)).toEqual(['openai::gpt-6.2-sol', 'openai::o4-mini'])
    const r = await p.chat({ model: 'gpt-6.2-sol', messages: [{ role: 'user', content: 'hi' }], temperature: 0.2 })
    expect(r.content).toBe('Hello')
    expect(bodies[0]!.temperature).toBeUndefined()
    expect(headers[0]!.authorization).toBe('Bearer sk-openai')
  })

  it('keeps Gemini thought signatures on tool calls and sends them back', async () => {
    const url = await listen((req, _b, res) => {
      if (req.url === '/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: [{ id: 'models/gemini-3.8-flash' }, { id: 'models/gemini-embedding-2' }] }))
        return
      }
      sse(res, [
        [null, { choices: [{ delta: { tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'list_files', arguments: '{}' }, extra_content: { google: { thought_signature: 'sig-g' } } }] } }] }],
        [null, { choices: [{ delta: {}, finish_reason: 'tool_calls' }] }],
        [null, '[DONE]']
      ])
    })
    const p = new OpenAICompatibleProvider(cfg('gemini', url), () => 'g-key')
    expect((await p.listModels()).map((m) => m.name)).toEqual(['gemini-3.8-flash'])
    const r = await p.chat({ model: 'gemini-3.8-flash', messages: [{ role: 'user', content: 'list' }] })
    expect(r.toolCalls).toEqual([{ id: 'call_1', name: 'list_files', arguments: {}, extra: { google: { thought_signature: 'sig-g' } } }])
    await p.chat({
      model: 'gemini-3.8-flash',
      messages: [
        { role: 'user', content: 'list' },
        { role: 'assistant', content: '', toolCalls: r.toolCalls },
        { role: 'tool', content: 'a.html', toolName: 'list_files', toolCallId: 'call_1' }
      ]
    })
    const sent = (bodies[1]!.messages as { tool_calls?: { extra_content?: unknown }[] }[])[1]!
    expect(sent.tool_calls![0]!.extra_content).toEqual({ google: { thought_signature: 'sig-g' } })
  })
})
