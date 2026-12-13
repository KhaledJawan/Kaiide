import { describe, expect, it } from 'vitest'
import { parseTextToolCalls } from '../../src/main/modules/agent/prompts'
import { lineDiff } from '../../src/main/modules/agent/tools/diff'
import { isLoopback } from '../../src/main/modules/ai/provider'

describe('text tool protocol', () => {
  it('extracts tool calls and keeps the visible text', () => {
    const r = parseTextToolCalls('I will read it.\n<tool_call>{"name":"read_file","arguments":{"path":"index.html"}}</tool_call>')
    expect(r.calls).toEqual([{ name: 'read_file', arguments: { path: 'index.html' } }])
    expect(r.visible.trim()).toBe('I will read it.')
  })

  it('marks malformed JSON as invalid so the engine reports it back to the model', () => {
    const r = parseTextToolCalls('<tool_call>{not json}</tool_call>')
    expect(r.calls).toEqual([{ name: '__invalid__', arguments: { raw: '{not json}' } }])
  })
})

describe('lineDiff', () => {
  it('counts added and removed lines', () => {
    const d = lineDiff('a\nb\nc\n', 'a\nB\nc\nd\n', 'f.txt')
    expect(d.additions).toBe(2)
    expect(d.deletions).toBe(1)
  })
})

describe('isLoopback', () => {
  it('only treats local addresses as local', () => {
    expect(isLoopback('http://127.0.0.1:11434')).toBe(true)
    expect(isLoopback('http://localhost:11434')).toBe(true)
    expect(isLoopback('http://[::1]:11434')).toBe(true)
    expect(isLoopback('https://api.example.com')).toBe(false)
    expect(isLoopback('http://localhost.evil.com')).toBe(false)
  })
})
