import { z } from 'zod'
import type * as T from './types'
import { PROJECT_TYPES } from './types'

// Every renderer -> main call goes through one of these channels. The main process validates
// the payload with the schema before it reaches a module, so a compromised renderer cannot
// pass arbitrary shapes into services.

const id = z.string().min(1).max(128)
const mode = z.enum(['ask', 'plan', 'build', 'review'])
const permissionLevel = z.enum(['read', 'edit', 'command', 'network', 'browser', 'database', 'external'])
const permissionDecision = z.enum(['allow', 'ask', 'deny'])

export const inspectedElementSchema = z.object({
  tag: z.string().max(64),
  id: z.string().max(256).nullable(),
  classes: z.array(z.string().max(256)).max(64),
  text: z.string().max(2000),
  selector: z.string().max(2000),
  route: z.string().max(2000),
  url: z.string().max(4000),
  rect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
  styles: z.record(z.string().max(64), z.string().max(512)),
  attributes: z.record(z.string().max(64), z.string().max(1000)),
  accessibility: z.object({ role: z.string().max(128).nullable(), name: z.string().max(1000).nullable() }),
  component: z
    .object({ name: z.string().max(256), framework: z.string().max(64), file: z.string().max(2000).nullable() })
    .nullable(),
  sourceCandidates: z
    .array(z.object({ file: z.string().max(2000), line: z.number(), reason: z.string().max(500) }))
    .max(20)
})

export const contextTagSchema = z.object({
  kind: z.enum(['section', 'element', 'file', 'route']),
  id: z.string().max(512),
  label: z.string().max(512),
  element: inspectedElementSchema.optional()
})

const attachmentSchema = z.object({
  name: z.string().max(256),
  mime: z.string().max(128),
  data: z.string().max(15_000_000),
  kind: z.enum(['image', 'text'])
})

const recommendationSchema = z.object({
  name: z.string().min(1).max(80),
  type: z.enum(PROJECT_TYPES),
  summary: z.string().max(2000),
  stack: z.array(z.string().max(80)).max(20),
  architecture: z.string().max(4000),
  steps: z.array(z.string().max(400)).max(30)
})
export type ProjectRecommendation = z.infer<typeof recommendationSchema>
export { recommendationSchema }

const providerSchema = z.object({
  id,
  kind: z.enum(['ollama', 'openai-compatible', 'openai', 'anthropic', 'gemini']),
  name: z.string().min(1).max(80),
  baseUrl: z.string().url().max(500),
  enabled: z.boolean(),
  allowProjectContext: z.boolean(),
  hasApiKey: z.boolean()
})

export const settingsPatchSchema = z
  .object({
    theme: z.enum(['light', 'dark', 'system']),
    language: z.enum(['en', 'de', 'fa']),
    providers: z.array(providerSchema).max(20),
    activeProviderId: id,
    modelPerMode: z.object({ ask: z.string(), plan: z.string(), build: z.string(), review: z.string() }).partial(),
    defaultModel: z.string().max(256).nullable(),
    contextWindow: z.number().int().min(2048).max(1_048_576),
    temperature: z.number().min(0).max(2),
    permissions: z.record(permissionLevel, permissionDecision),
    trustedCommands: z.array(z.string().max(300)).max(200),
    offlineMode: z.boolean(),
    agent: z.object({
      maxSteps: z.number().int().min(1).max(200),
      maxToolRetries: z.number().int().min(0).max(10),
      commandTimeoutSec: z.number().int().min(5).max(3600)
    }),
    developerMode: z.boolean(),
    projectsDir: z.string().max(4096).nullable()
  })
  .partial()

export const viewportSchema = z.object({
  preset: z.enum(['desktop', 'tablet', 'mobile', 'custom']),
  width: z.number().int().min(200).max(7680),
  height: z.number().int().min(200).max(4320)
})

export const boundsSchema = z
  .object({
    x: z.number().int().min(0).max(20000),
    y: z.number().int().min(0).max(20000),
    width: z.number().int().min(0).max(20000),
    height: z.number().int().min(0).max(20000)
  })
  .nullable()

export const ipcSchemas = {
  'app:info': z.void(),
  'app:openExternal': z.object({ url: z.string().url().max(2000) }),
  'app:showInFolder': z.object({ projectId: id }),
  'app:pickDirectory': z.object({ title: z.string().max(200).optional() }),
  'app:pickFiles': z.void(),
  'app:openProjectWindow': z.object({ projectId: id }),

  'settings:get': z.void(),
  'settings:update': settingsPatchSchema,
  'settings:setApiKey': z.object({ providerId: id, apiKey: z.string().max(4000) }),

  'projects:list': z.void(),
  'projects:create': z.object({
    name: z.string().min(1).max(80),
    parentDir: z.string().min(1).max(4096),
    type: z.enum(PROJECT_TYPES),
    description: z.string().max(4000),
    stack: z.array(z.string().max(80)).max(20),
    initialPrompt: z.string().max(8000).optional()
  }),
  'projects:import': z.object({ path: z.string().min(1).max(4096) }),
  'projects:clone': z.object({ url: z.string().min(1).max(2000), parentDir: z.string().min(1).max(4096) }),
  'projects:update': z.object({
    id,
    patch: z
      .object({
        name: z.string().min(1).max(80),
        favorite: z.boolean(),
        archived: z.boolean(),
        category: z.string().max(80),
        description: z.string().max(4000),
        type: z.enum(PROJECT_TYPES)
      })
      .partial()
  }),
  'projects:remove': z.object({ id }),
  'projects:open': z.object({ id }),
  'projects:recommend': z.object({ description: z.string().min(3).max(4000), model: z.string().max(256).nullable() }),

  'analysis:get': z.object({ projectId: id }),
  'analysis:rescan': z.object({ projectId: id }),

  'conversations:list': z.object({ projectId: id }),
  'conversations:create': z.object({ projectId: id, title: z.string().max(200).optional() }),
  'conversations:rename': z.object({ id, title: z.string().min(1).max(200) }),
  'conversations:delete': z.object({ id }),
  'conversations:messages': z.object({ conversationId: id }),

  'agent:send': z.object({
    conversationId: id,
    text: z.string().min(1).max(20000),
    mode,
    model: z.string().min(1).max(256),
    context: z.array(contextTagSchema).max(30),
    attachments: z.array(attachmentSchema).max(10)
  }),
  'agent:retry': z.object({ conversationId: id, model: z.string().min(1).max(256) }),
  'agent:cancel': z.object({ conversationId: id }),
  'agent:approve': z.object({
    approvalId: id,
    decision: z.enum(['approve', 'reject']),
    rememberForSession: z.boolean()
  }),
  'agent:pendingApprovals': z.void(),

  'ai:status': z.void(),
  'ai:testConnection': z.object({ providerId: id }),
  'ai:models': z.object({ providerId: id.optional() }),
  'ai:allModels': z.void(),
  'ai:pull': z.object({ model: z.string().min(1).max(256) }),
  'ai:cancelPull': z.object({ model: z.string().min(1).max(256) }),
  'ai:delete': z.object({ model: z.string().min(1).max(256) }),
  'ai:suggestions': z.void(),
  'ai:registry': z.void(),

  'runtime:list': z.object({ projectId: id }),
  'runtime:start': z.object({ projectId: id }),
  'runtime:install': z.object({ projectId: id }),
  'runtime:stop': z.object({ processId: id }),
  'runtime:restart': z.object({ projectId: id }),
  'runtime:logs': z.object({ processId: id, limit: z.number().int().min(1).max(5000).optional() }),
  'runtime:toolchains': z.void(),

  'preview:setBounds': z.object({ bounds: boundsSchema, viewport: viewportSchema }),
  'preview:navigate': z.object({ url: z.string().max(4000) }),
  'preview:back': z.void(),
  'preview:forward': z.void(),
  'preview:reload': z.void(),
  'preview:state': z.void(),
  'preview:screenshot': z.void(),
  'preview:inspect': z.object({ enabled: z.boolean() }),
  'preview:devtools': z.void(),
  'preview:console': z.void(),
  'preview:attach': z.object({ projectId: id.nullable() }),

  'git:info': z.object({ projectId: id }),
  'git:init': z.object({ projectId: id }),
  'git:checkpoints': z.object({ projectId: id }),
  'git:createCheckpoint': z.object({ projectId: id, message: z.string().min(1).max(200) }),
  'git:restore': z.object({ projectId: id, checkpointId: id }),
  'git:changes': z.object({ projectId: id, checkpointId: id }),

  'hardware:snapshot': z.void()
} as const

export type IpcChannel = keyof typeof ipcSchemas
export type IpcInput<C extends IpcChannel> = z.input<(typeof ipcSchemas)[C]>

export interface IpcOutputs {
  'app:info': T.AppInfo
  'app:openExternal': void
  'app:showInFolder': void
  'app:pickDirectory': string | null
  'app:pickFiles': T.Attachment[]
  'app:openProjectWindow': void
  'settings:get': T.AppSettings
  'settings:update': T.AppSettings
  'settings:setApiKey': T.AppSettings
  'projects:list': T.Project[]
  'projects:create': T.Project
  'projects:import': T.Project
  'projects:clone': T.Project
  'projects:update': T.Project
  'projects:remove': void
  'projects:open': T.Project
  'projects:recommend': ProjectRecommendation
  'analysis:get': T.ProjectAnalysis | null
  'analysis:rescan': T.ProjectAnalysis
  'conversations:list': T.Conversation[]
  'conversations:create': T.Conversation
  'conversations:rename': T.Conversation
  'conversations:delete': void
  'conversations:messages': T.ChatMessage[]
  'agent:send': { messageId: string }
  'agent:retry': { messageId: string }
  'agent:cancel': void
  'agent:approve': void
  'agent:pendingApprovals': T.ApprovalRequest[]
  'ai:status': T.ProviderStatus
  'ai:testConnection': T.ProviderStatus
  'ai:models': T.ModelInfo[]
  'ai:allModels': { models: T.ModelInfo[]; errors: { providerId: string; name: string; error: string }[] }
  'ai:pull': void
  'ai:cancelPull': void
  'ai:delete': void
  'ai:suggestions': T.ModelSuggestion[]
  'ai:registry': T.RegistryEntry[]
  'runtime:list': T.RuntimeProcess[]
  'runtime:start': T.RuntimeProcess
  'runtime:install': T.RuntimeProcess
  'runtime:stop': void
  'runtime:restart': T.RuntimeProcess
  'runtime:logs': T.LogLine[]
  'runtime:toolchains': T.ToolchainInfo[]
  'preview:setBounds': void
  'preview:navigate': void
  'preview:back': void
  'preview:forward': void
  'preview:reload': void
  'preview:state': T.PreviewState
  'preview:screenshot': { dataUrl: string; path: string } | null
  'preview:inspect': void
  'preview:devtools': void
  'preview:console': T.ConsoleEntry[]
  'preview:attach': void
  'git:info': T.GitInfo
  'git:init': T.GitInfo
  'git:checkpoints': T.Checkpoint[]
  'git:createCheckpoint': T.Checkpoint
  'git:restore': T.Checkpoint
  'git:changes': T.FileChange[]
  'hardware:snapshot': T.HardwareSnapshot
}

// main -> renderer events
export type AppEvent =
  | { type: 'message:update'; message: T.ChatMessage }
  | { type: 'message:delta'; conversationId: string; messageId: string; delta: string }
  | { type: 'approval:request'; request: T.ApprovalRequest }
  | { type: 'approval:resolved'; approvalId: string }
  | { type: 'agent:busy'; conversationId: string; busy: boolean }
  | { type: 'analysis:updated'; analysis: T.ProjectAnalysis }
  | { type: 'runtime:process'; process: T.RuntimeProcess }
  | { type: 'runtime:log'; line: T.LogLine }
  | { type: 'preview:state'; state: T.PreviewState }
  | { type: 'preview:console'; entry: T.ConsoleEntry }
  | { type: 'preview:element'; element: T.InspectedElement }
  | { type: 'preview:elementCleared' }
  | { type: 'ai:pull'; progress: T.PullProgress }
  | { type: 'ai:status'; status: T.ProviderStatus }
  | { type: 'checkpoints:updated'; projectId: string }
  | { type: 'projects:updated' }
  | { type: 'settings:updated'; settings: T.AppSettings }

export const IPC_INVOKE = 'kaiide:invoke'
export const IPC_EVENT = 'kaiide:event'
