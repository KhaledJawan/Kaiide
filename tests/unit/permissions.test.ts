import { describe, expect, it } from 'vitest'
import { EventBus } from '../../src/main/lib/events'
import { DEFAULT_POLICY, PermissionManager, type PermissionCheck } from '../../src/main/modules/permissions/permissions'
import type { AppEvent } from '../../src/shared/ipc'

function setup(policy = DEFAULT_POLICY): { pm: PermissionManager; events: AppEvent[] } {
  const bus = new EventBus()
  const events: AppEvent[] = []
  bus.on((e) => events.push(e))
  return { pm: new PermissionManager(bus, () => policy), events }
}

const base: PermissionCheck = {
  conversationId: 'c1',
  activityId: 'a1',
  tool: 'write_file',
  permission: 'edit',
  title: 'Write index.html',
  detail: '',
  preview: null,
  destructive: false,
  sessionKey: 'edit'
}

describe('PermissionManager', () => {
  it('allows reads by default without asking', async () => {
    const { pm, events } = setup()
    expect(await pm.check({ ...base, permission: 'read', sessionKey: 'read' })).toEqual({ allowed: true, via: 'policy' })
    expect(events).toHaveLength(0)
  })

  it('denies external actions by policy', async () => {
    const { pm } = setup()
    const r = await pm.check({ ...base, permission: 'external' })
    expect(r.allowed).toBe(false)
  })

  it('asks for edits and honours the answer', async () => {
    const { pm, events } = setup()
    const pending = pm.check(base)
    const req = pm.pendingRequests()[0]
    expect(req?.title).toBe('Write index.html')
    pm.respond(req!.id, false, false)
    expect(await pending).toMatchObject({ allowed: false, via: 'user' })
    expect(events.map((e) => e.type)).toEqual(['approval:request', 'approval:resolved'])
  })

  it('remembers "allow for this session" per conversation', async () => {
    const { pm } = setup()
    const first = pm.check(base)
    pm.respond(pm.pendingRequests()[0]!.id, true, true)
    expect(await first).toMatchObject({ allowed: true, via: 'user' })
    expect(await pm.check(base)).toEqual({ allowed: true, via: 'session' })
    // Another conversation still asks.
    const other = pm.check({ ...base, conversationId: 'c2' })
    expect(pm.pendingRequests()).toHaveLength(1)
    pm.respond(pm.pendingRequests()[0]!.id, false, false)
    await other
  })

  it('always asks for destructive actions, even with a session grant or allow policy', async () => {
    const { pm } = setup({ ...DEFAULT_POLICY, edit: 'allow' })
    const p = pm.check({ ...base, destructive: true, tool: 'delete_file' })
    expect(pm.pendingRequests()).toHaveLength(1)
    pm.respond(pm.pendingRequests()[0]!.id, true, true)
    await p
    const again = pm.check({ ...base, destructive: true })
    expect(pm.pendingRequests()).toHaveLength(1)
    pm.respond(pm.pendingRequests()[0]!.id, false, false)
    expect((await again).allowed).toBe(false)
  })

  it('cancels a pending request when the run is stopped', async () => {
    const { pm } = setup()
    const ctrl = new AbortController()
    const p = pm.check({ ...base, signal: ctrl.signal })
    ctrl.abort()
    expect(await p).toMatchObject({ allowed: false, via: 'cancelled' })
    expect(pm.pendingRequests()).toHaveLength(0)
  })
})
