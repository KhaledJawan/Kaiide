import type { ApprovalRequest, PermissionDecision, PermissionLevel, PermissionPolicy } from '@shared/types'
import type { EventBus } from '../../lib/events'
import { newId } from '../../lib/ids'

export const DEFAULT_POLICY: PermissionPolicy = {
  read: 'allow',
  edit: 'ask',
  command: 'ask',
  network: 'ask',
  browser: 'ask',
  database: 'ask',
  external: 'deny'
}

export const PERMISSION_LABELS: Record<PermissionLevel, string> = {
  read: 'Look at the project',
  edit: 'Change files',
  command: 'Run commands',
  network: 'Use the internet',
  browser: 'Control a browser',
  database: 'Change databases',
  external: 'Act outside your computer'
}

interface Pending {
  request: ApprovalRequest
  sessionKey: string
  resolve: (approved: boolean) => void
}

export interface PermissionCheck {
  conversationId: string
  activityId: string
  tool: string
  permission: PermissionLevel
  title: string
  detail: string
  preview: string | null
  /** Destructive and high-risk actions always ask, even if the policy says allow. */
  destructive: boolean
  /** Key for "allow for this session", e.g. "edit" or "command:npm install". */
  sessionKey: string
  /** Pre-approved by the user's trusted command list. */
  trusted?: boolean
  signal?: AbortSignal
}

export type CheckOutcome = { allowed: true; via: 'policy' | 'session' | 'trusted' | 'user' } | { allowed: false; via: 'policy' | 'user' | 'cancelled'; reason: string }

/**
 * Permission Manager: evaluates the policy, remembers per-conversation session grants and
 * brokers approval requests to the UI. Approval is only ever granted by a user action that
 * arrives through IPC; nothing the model writes can approve a request.
 */
export class PermissionManager {
  private pending = new Map<string, Pending>()
  private sessionGrants = new Map<string, Set<string>>() // conversationId -> keys

  constructor(
    private readonly bus: EventBus,
    private readonly getPolicy: () => PermissionPolicy
  ) {}

  decisionFor(level: PermissionLevel): PermissionDecision {
    return this.getPolicy()[level] ?? 'ask'
  }

  async check(c: PermissionCheck): Promise<CheckOutcome> {
    const decision = this.decisionFor(c.permission)
    if (decision === 'deny') {
      return { allowed: false, via: 'policy', reason: `"${PERMISSION_LABELS[c.permission]}" is set to Deny in Settings > Permissions.` }
    }
    if (!c.destructive) {
      if (decision === 'allow') return { allowed: true, via: 'policy' }
      if (c.trusted) return { allowed: true, via: 'trusted' }
      if (this.sessionGrants.get(c.conversationId)?.has(c.sessionKey)) return { allowed: true, via: 'session' }
    }
    const request: ApprovalRequest = {
      id: newId(),
      conversationId: c.conversationId,
      activityId: c.activityId,
      tool: c.tool,
      permission: c.permission,
      title: c.title,
      detail: c.detail,
      preview: c.preview,
      destructive: c.destructive,
      createdAt: Date.now()
    }
    const approved = await new Promise<boolean | 'cancelled'>((resolve) => {
      const done = (v: boolean | 'cancelled'): void => {
        this.pending.delete(request.id)
        this.bus.emit({ type: 'approval:resolved', approvalId: request.id })
        resolve(v)
      }
      if (c.signal?.aborted) return done('cancelled')
      c.signal?.addEventListener('abort', () => done('cancelled'), { once: true })
      this.pending.set(request.id, { request, sessionKey: c.sessionKey, resolve: (v) => done(v) })
      this.bus.emit({ type: 'approval:request', request })
    })
    if (approved === 'cancelled') return { allowed: false, via: 'cancelled', reason: 'Stopped by the user.' }
    return approved ? { allowed: true, via: 'user' } : { allowed: false, via: 'user', reason: 'The user rejected this action.' }
  }

  respond(approvalId: string, approve: boolean, rememberForSession: boolean): void {
    const p = this.pending.get(approvalId)
    if (!p) return
    if (approve && rememberForSession && !p.request.destructive) {
      const set = this.sessionGrants.get(p.request.conversationId) ?? new Set<string>()
      set.add(p.sessionKey)
      this.sessionGrants.set(p.request.conversationId, set)
    }
    p.resolve(approve)
  }

  pendingRequests(): ApprovalRequest[] {
    return [...this.pending.values()].map((p) => p.request)
  }

  clearSession(conversationId: string): void {
    this.sessionGrants.delete(conversationId)
  }
}
