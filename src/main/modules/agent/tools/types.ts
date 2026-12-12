import type { z } from 'zod'
import type { PermissionLevel, ProjectAnalysis, RuntimeProcess, ConsoleEntry } from '@shared/types'
import type { SafeFs } from '../../fs/safe-fs'
import type { RuntimeManager } from '../../runtime/runtime'
import type { GitManager } from '../../git/git'

export interface PreviewProbe {
  /** Current URL, title, console errors and visible text of the embedded preview. */
  inspect(projectId: string): Promise<{ url: string | null; title: string; console: ConsoleEntry[]; text: string } | null>
  open(projectId: string, url: string): Promise<void>
}

export interface ToolContext {
  projectId: string
  conversationId: string
  root: string
  fs: SafeFs
  runtime: RuntimeManager
  git: GitManager
  preview: PreviewProbe | null
  getAnalysis: () => Promise<ProjectAnalysis>
  startServer: () => Promise<RuntimeProcess>
  trustedCommands: string[]
  commandTimeoutMs: number
  signal: AbortSignal
}

export interface ToolOutput {
  ok: boolean
  /** Text returned to the model. */
  output: string
  /** One-line human description of the outcome for the UI. */
  summary: string
  changedFiles?: string[]
}

export interface AgentTool<S extends z.ZodType = z.ZodType> {
  name: string
  description: string
  permission: PermissionLevel
  schema: S
  timeoutMs: number
  /** True when the tool never changes anything (allowed in Ask/Plan/Review). */
  readOnly: boolean
  title(input: z.infer<S>): string
  run(input: z.infer<S>, ctx: ToolContext): Promise<ToolOutput>
  /** Detail shown in the approval card (diff, command line). */
  preview?(input: z.infer<S>, ctx: ToolContext): Promise<string | null>
  destructive?(input: z.infer<S>): boolean
  /** Scope of "allow for this session". */
  sessionKey?(input: z.infer<S>): string
  /** Matches the user's trusted command list. */
  trusted?(input: z.infer<S>, ctx: ToolContext): boolean
  /** Reject inputs before asking the user (e.g. invalid command). */
  precheck?(input: z.infer<S>, ctx: ToolContext): string | null
}

export function defineTool<S extends z.ZodType>(tool: AgentTool<S>): AgentTool<S> {
  return tool
}
