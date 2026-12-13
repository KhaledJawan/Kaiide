import type { AgentMode, Attachment, ChangeSummary, ChatMessage, ContextTag, FileChange, Project, ProjectAnalysis, RuntimeProcess, ToolActivity } from '@shared/types'
import type { EventBus } from '../../lib/events'
import { newId } from '../../lib/ids'
import { errorMessage, UserError } from '../../lib/errors'
import type { Repositories } from '../storage/repositories'
import type { PermissionManager } from '../permissions/permissions'
import type { AiManager } from '../ai/manager'
import type { SettingsService } from '../settings/settings'
import type { RuntimeManager } from '../runtime/runtime'
import type { GitManager } from '../git/git'
import { SafeFs } from '../fs/safe-fs'
import { buildContext } from '../context/context'
import { OllamaProvider } from '../ai/ollama'
import { type LlmMessage, ProviderError, type ToolCall } from '../ai/provider'
import { parseTextToolCalls, systemPrompt, toolJsonSchema } from './prompts'
import { toolsForMode, ALL_TOOLS } from './tools'
import type { AgentTool, PreviewProbe, ToolContext, ToolOutput } from './tools/types'
import { lineDiff } from './tools/diff'

export interface ProjectAccess {
  get(projectId: string): Project
  analysis(projectId: string): Promise<ProjectAnalysis>
  refreshAnalysis(projectId: string): Promise<ProjectAnalysis>
  startServer(projectId: string): Promise<RuntimeProcess>
  afterAgentChanges(projectId: string): Promise<void>
}

export interface AgentDeps {
  repos: Repositories
  bus: EventBus
  permissions: PermissionManager
  ai: AiManager
  settings: SettingsService
  runtime: RuntimeManager
  git: GitManager
  projects: ProjectAccess
  preview: PreviewProbe | null
}

interface RunState {
  controller: AbortController
  message: ChatMessage
  checkpointId: string | null
  checkpointCommit: string | null
  /** Before-images for files changed when Git is unavailable. */
  originals: Map<string, string | null>
  lastPersist: number
}

/**
 * AI Agent Engine. A supervised tool-use loop:
 * understand -> gather context -> plan/act with validated tools -> permission checks ->
 * checkpoint before the first change -> execute -> verify in the preview -> summarise.
 */
export class AgentEngine {
  private runs = new Map<string, RunState>()

  constructor(private readonly d: AgentDeps) {}

  isBusy(conversationId: string): boolean {
    return this.runs.has(conversationId)
  }

  cancel(conversationId: string): void {
    this.runs.get(conversationId)?.controller.abort()
  }

  cancelAll(): void {
    for (const r of this.runs.values()) r.controller.abort()
  }

  async send(input: { conversationId: string; text: string; mode: AgentMode; model: string; context: ContextTag[]; attachments: Attachment[] }): Promise<{ messageId: string }> {
    const conv = this.d.repos.conversations.get(input.conversationId)
    if (!conv) throw new UserError('Conversation not found')
    if (this.runs.has(conv.id)) throw new UserError('KAIIDE is still working on the previous request. Stop it first.')
    const user: ChatMessage = {
      id: newId(),
      conversationId: conv.id,
      role: 'user',
      content: input.text,
      mode: input.mode,
      model: input.model,
      context: input.context,
      attachments: input.attachments.map((a) => ({ name: a.name, mime: a.mime, kind: a.kind })),
      activities: [],
      changes: null,
      status: 'complete',
      error: null,
      stats: null,
      createdAt: Date.now()
    }
    this.d.repos.conversations.upsertMessage(user)
    this.d.bus.emit({ type: 'message:update', message: user })
    if (conv.title === 'New conversation') {
      const title = input.text.replace(/\s+/g, ' ').trim().slice(0, 60)
      this.d.repos.conversations.rename(conv.id, title)
    } else this.d.repos.conversations.touch(conv.id)
    return this.start(conv.projectId, conv.id, user, input.attachments)
  }

  async retry(conversationId: string, model: string): Promise<{ messageId: string }> {
    const conv = this.d.repos.conversations.get(conversationId)
    if (!conv) throw new UserError('Conversation not found')
    if (this.runs.has(conversationId)) throw new UserError('KAIIDE is still working.')
    const messages = this.d.repos.conversations.messages(conversationId)
    const lastUser = [...messages].reverse().find((m) => m.role === 'user')
    if (!lastUser) throw new UserError('Nothing to retry')
    for (const m of messages.filter((m) => m.createdAt >= lastUser.createdAt && m.role === 'assistant')) this.d.repos.conversations.deleteMessage(m.id)
    return this.start(conv.projectId, conversationId, { ...lastUser, model }, [])
  }

  private start(projectId: string, conversationId: string, user: ChatMessage, attachments: Attachment[]): { messageId: string } {
    const assistant: ChatMessage = {
      id: newId(),
      conversationId,
      role: 'assistant',
      content: '',
      mode: user.mode,
      model: user.model,
      context: [],
      attachments: [],
      activities: [],
      changes: null,
      status: 'streaming',
      error: null,
      stats: null,
      createdAt: Date.now() + 1
    }
    const state: RunState = { controller: new AbortController(), message: assistant, checkpointId: null, checkpointCommit: null, originals: new Map(), lastPersist: 0 }
    this.runs.set(conversationId, state)
    this.persist(state, true)
    this.d.bus.emit({ type: 'agent:busy', conversationId, busy: true })
    void this.run(projectId, user, attachments, state)
      .catch((err) => {
        state.message.status = state.controller.signal.aborted ? 'cancelled' : 'error'
        state.message.error = state.controller.signal.aborted ? null : errorMessage(err)
      })
      .finally(async () => {
        for (const a of state.message.activities) {
          if (['pending', 'running', 'awaiting_approval'].includes(a.status)) {
            a.status = 'cancelled'
            a.finishedAt = Date.now()
          }
        }
        try {
          if (state.message.activities.some((a) => a.changedFiles.length > 0)) {
            state.message.changes = await this.summarizeChanges(projectId, state)
            await this.d.projects.afterAgentChanges(projectId)
          }
        } catch (err) {
          console.error('[agent] change summary failed', err)
        }
        this.persist(state, true)
        this.runs.delete(conversationId)
        this.d.permissions.clearSession(conversationId)
        this.d.bus.emit({ type: 'agent:busy', conversationId, busy: false })
      })
    return { messageId: assistant.id }
  }

  private persist(state: RunState, force = false): void {
    const now = Date.now()
    if (!force && now - state.lastPersist < 400) return
    state.lastPersist = now
    this.d.repos.conversations.upsertMessage(state.message)
    this.d.bus.emit({ type: 'message:update', message: { ...state.message, activities: [...state.message.activities] } })
  }

  private async run(projectId: string, user: ChatMessage, attachments: Attachment[], state: RunState): Promise<void> {
    const settings = this.d.settings.get()
    const project = this.d.projects.get(projectId)
    const signal = state.controller.signal
    const mode = user.mode
    const { provider, model } = this.d.ai.resolveModel(user.model ?? settings.defaultModel ?? '')
    if (!model) throw new UserError('Choose an AI model first.')
    this.d.ai.assertMaySendProjectContext(provider)

    const fs = new SafeFs(project.path)
    const analysis = await this.d.projects.analysis(projectId)
    const git = await this.d.git.info(project.path).catch(() => null)
    const server = this.d.runtime.activeServer(projectId) ?? null
    const { text: contextText } = await buildContext({
      project,
      analysis,
      tags: user.context,
      fs,
      git,
      checkpoints: this.d.repos.checkpoints.list(projectId),
      server,
      budgetChars: Math.max(4000, Math.floor(settings.contextWindow * 3 * 0.4))
    })

    const tools = toolsForMode(mode)
    let native = true
    if (provider instanceof OllamaProvider) {
      try {
        native = (await provider.show(model)).capabilities.includes('tools')
      } catch {
        native = false
      }
    }

    const history = this.d.repos.conversations
      .messages(user.conversationId)
      .filter((m) => m.id !== user.id && m.createdAt < user.createdAt && m.status !== 'streaming')
      .slice(-12)
      .map<LlmMessage>((m) => ({ role: m.role, content: m.role === 'assistant' ? m.content || '(no reply)' : m.content }))

    const textAttachments = attachments.filter((a) => a.kind === 'text').map((a) => `# Attached file: ${a.name}\n\`\`\`\n${a.data.slice(0, 40000)}\n\`\`\``)
    const images = attachments.filter((a) => a.kind === 'image').map((a) => a.data)

    const messages: LlmMessage[] = [
      { role: 'system', content: systemPrompt(mode, tools, native) },
      ...history,
      {
        role: 'user',
        content: `${contextText}\n\n${textAttachments.join('\n\n')}\n\n# Request\n${user.content}`,
        ...(images.length ? { images } : {})
      }
    ]

    const ctx: ToolContext = {
      projectId,
      conversationId: user.conversationId,
      root: project.path,
      fs,
      runtime: this.d.runtime,
      git: this.d.git,
      preview: this.d.preview,
      getAnalysis: () => this.d.projects.refreshAnalysis(projectId),
      startServer: () => this.d.projects.startServer(projectId),
      trustedCommands: settings.trustedCommands,
      commandTimeoutMs: settings.agent.commandTimeoutSec * 1000,
      signal
    }

    let totalTokens = 0
    let speed: number | null = null
    let consecutiveFailures = 0
    for (let step = 0; step < settings.agent.maxSteps; step++) {
      if (signal.aborted) break
      if (step > 0 && state.message.content && !state.message.content.endsWith('\n\n')) this.appendText(state, '\n\n')
      const stepStart = state.message.content.length
      let streamedThisStep = ''
      const onDelta = (delta: string): void => {
        streamedThisStep += delta
        // Hide raw tool-call markup from the user while streaming in text-protocol mode.
        if (!native && (streamedThisStep.includes('<tool_call') || /<tool_?c?a?l?l?$/.test(streamedThisStep))) return
        this.appendText(state, delta)
      }
      let result
      try {
        result = await provider.chat(
          {
            model,
            messages,
            tools: native ? tools.map((t) => ({ name: t.name, description: t.description, parameters: toolJsonSchema(t) })) : undefined,
            numCtx: settings.contextWindow,
            temperature: settings.temperature,
            signal
          },
          onDelta
        )
      } catch (err) {
        if (native && err instanceof ProviderError && /does not support tools/i.test(err.message)) {
          native = false
          messages[0] = { role: 'system', content: systemPrompt(mode, tools, false) }
          step--
          continue
        }
        if (err instanceof ProviderError && err.kind === 'cancelled') break
        throw err
      }
      totalTokens += result.evalCount
      speed = result.tokensPerSecond ?? speed

      let calls: ToolCall[] = result.toolCalls
      let assistantText = result.content
      if (!native) {
        const parsed = parseTextToolCalls(result.content)
        calls = parsed.calls.map((c) => ({ id: newId(), name: c.name, arguments: c.arguments }))
        assistantText = parsed.visible
        // Replace whatever was streamed for this step with the cleaned text.
        state.message.content = state.message.content.slice(0, stepStart) + assistantText
        this.persist(state, true)
      }
      messages.push({
        role: 'assistant',
        content: assistantText,
        ...(native && calls.length ? { toolCalls: calls } : {}),
        ...(native && result.providerData !== undefined ? { providerData: result.providerData } : {})
      })
      if (calls.length === 0) break

      const results: string[] = []
      for (const call of calls) {
        if (signal.aborted) break
        const out = await this.executeTool(call, mode, ctx, state, user)
        consecutiveFailures = out.ok ? 0 : consecutiveFailures + 1
        if (native) messages.push({ role: 'tool', content: out.output, toolName: call.name, toolCallId: call.id })
        else results.push(`<tool_result name="${call.name}">\n${out.output}\n</tool_result>`)
      }
      if (!native && results.length) messages.push({ role: 'user', content: `${results.join('\n')}\n\nContinue.` })
      if (consecutiveFailures > settings.agent.maxToolRetries + 2) {
        this.appendText(state, '\n\nI stopped because several actions in a row failed. Check the activity above, then tell me how to continue.')
        break
      }
      if (step === settings.agent.maxSteps - 1) this.appendText(state, `\n\nI reached the limit of ${settings.agent.maxSteps} steps for one request. Say "continue" to keep going.`)
    }

    state.message.status = signal.aborted ? 'cancelled' : 'complete'
    state.message.stats = { tokens: totalTokens, tokensPerSecond: speed }
  }

  private appendText(state: RunState, delta: string): void {
    state.message.content += delta
    this.d.bus.emit({ type: 'message:delta', conversationId: state.message.conversationId, messageId: state.message.id, delta })
  }

  private async executeTool(call: ToolCall, mode: AgentMode, ctx: ToolContext, state: RunState, user: ChatMessage): Promise<ToolOutput> {
    const tool = ALL_TOOLS.find((t) => t.name === call.name) as AgentTool | undefined
    const allowed = toolsForMode(mode).some((t) => t.name === call.name)
    if (!tool) return { ok: false, output: `Unknown tool "${call.name}". Available: ${toolsForMode(mode).map((t) => t.name).join(', ')}`, summary: 'Unknown tool' }
    if (!allowed) return { ok: false, output: `${tool.name} is not available in ${mode} mode. Explain what you would change instead, or ask the user to switch to Build mode.`, summary: 'Not allowed in this mode' }
    const parsed = tool.schema.safeParse(call.arguments)
    if (!parsed.success) {
      return { ok: false, output: `Invalid arguments for ${tool.name}: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}`, summary: 'Invalid arguments' }
    }
    const input = parsed.data
    const activity: ToolActivity = {
      id: newId(),
      tool: tool.name,
      title: tool.title(input),
      permission: tool.permission,
      status: 'pending',
      startedAt: Date.now(),
      finishedAt: null,
      summary: null,
      input,
      output: null,
      changedFiles: []
    }
    state.message.activities.push(activity)
    const finish = (status: ToolActivity['status'], out: ToolOutput): ToolOutput => {
      activity.status = status
      activity.finishedAt = Date.now()
      activity.summary = out.summary
      activity.output = out.output.slice(0, 20000)
      activity.changedFiles = out.changedFiles ?? []
      this.d.repos.toolLog.record({ id: activity.id, projectId: ctx.projectId, conversationId: ctx.conversationId, tool: tool.name, permission: tool.permission, status, input, output: activity.output, startedAt: activity.startedAt, finishedAt: activity.finishedAt })
      this.persist(state, true)
      return out
    }
    this.persist(state, true)

    try {
      const rejectReason = tool.precheck?.(input, ctx) ?? null
      if (rejectReason) return finish('failed', { ok: false, output: `Not run: ${rejectReason}`, summary: rejectReason })

      let preview: string | null = null
      try {
        preview = (await tool.preview?.(input, ctx)) ?? null
      } catch {
        preview = null
      }
      activity.status = 'awaiting_approval'
      this.persist(state, true)
      const outcome = await this.d.permissions.check({
        conversationId: ctx.conversationId,
        activityId: activity.id,
        tool: tool.name,
        permission: tool.permission,
        title: activity.title,
        detail: tool.permission === 'command' ? 'Runs on this computer with your user account. This is not a sandbox.' : tool.permission === 'edit' ? 'Changes files in this project. KAIIDE saves a version first, so you can undo it.' : '',
        preview,
        destructive: tool.destructive?.(input) ?? false,
        sessionKey: tool.sessionKey?.(input) ?? tool.name,
        trusted: tool.trusted?.(input, ctx) ?? false,
        signal: ctx.signal
      })
      if (!outcome.allowed) {
        return finish(outcome.via === 'cancelled' ? 'cancelled' : 'rejected', { ok: false, output: `Not run: ${outcome.reason} Do not retry the same action; adapt or ask the user.`, summary: outcome.reason })
      }

      // Safe checkpoint before the first change in this run.
      if (!tool.readOnly && tool.permission === 'edit' && state.checkpointId === null) {
        await this.ensureCheckpoint(ctx, state, user)
      }
      if (!tool.readOnly && tool.permission === 'edit' && !state.checkpointCommit) {
        await this.rememberOriginal(ctx, state, (input as { path?: string }).path)
      }

      activity.status = 'running'
      this.persist(state, true)
      const out = await withTimeout(tool.run(input, ctx), tool.timeoutMs, `${tool.name} timed out after ${Math.round(tool.timeoutMs / 1000)} s`)
      return finish(out.ok ? 'done' : 'failed', out)
    } catch (err) {
      const msg = errorMessage(err)
      return finish(ctx.signal.aborted ? 'cancelled' : 'failed', { ok: false, output: `Error: ${msg}`, summary: msg })
    }
  }

  private async ensureCheckpoint(ctx: ToolContext, state: RunState, user: ChatMessage): Promise<void> {
    state.checkpointId = '' // attempted
    try {
      const info = await this.d.git.info(ctx.root)
      if (!info.isRepo) return
      const cp = await this.d.git.createCheckpoint(ctx.projectId, ctx.root, `Before: ${user.content.replace(/\s+/g, ' ').slice(0, 80)}`, 'agent')
      this.d.repos.checkpoints.insert(cp)
      state.checkpointId = cp.id
      state.checkpointCommit = cp.commit
      this.d.bus.emit({ type: 'checkpoints:updated', projectId: ctx.projectId })
    } catch (err) {
      console.warn('[agent] checkpoint failed', err)
    }
  }

  private async rememberOriginal(ctx: ToolContext, state: RunState, path: string | undefined): Promise<void> {
    if (!path || state.originals.has(path)) return
    try {
      state.originals.set(path, await ctx.fs.readText(path, { allowSensitive: true }))
    } catch {
      state.originals.set(path, null)
    }
  }

  private async summarizeChanges(projectId: string, state: RunState): Promise<ChangeSummary> {
    const project = this.d.projects.get(projectId)
    if (state.checkpointCommit) {
      const files = await this.d.git.changesSince(project.path, state.checkpointCommit)
      return { checkpointId: state.checkpointId || null, files }
    }
    const fs = new SafeFs(project.path)
    const files: FileChange[] = []
    for (const [file, before] of state.originals) {
      const after = await fs.readText(file, { allowSensitive: true }).catch(() => null)
      if (before === after) continue
      const d = lineDiff(before ?? '', after ?? '', file)
      files.push({ file, kind: before === null ? 'created' : after === null ? 'deleted' : 'modified', additions: d.additions, deletions: d.deletions })
    }
    return { checkpointId: null, files }
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout
  return Promise.race([
    p.finally(() => clearTimeout(timer)),
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms)
    })
  ])
}
