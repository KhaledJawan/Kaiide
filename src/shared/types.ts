// Shared, process-independent types for KAIIDE.
// Everything crossing the IPC boundary is declared here and validated in src/shared/ipc.ts.

export const PROJECT_TYPES = [
  'website',
  'web-app',
  'android',
  'ios',
  'cross-platform',
  'desktop',
  'backend',
  'api',
  'ai-agent',
  'automation',
  'full-stack',
  'unknown'
] as const
export type ProjectType = (typeof PROJECT_TYPES)[number]

export type StatusTone = 'working' | 'attention' | 'error' | 'not_configured' | 'in_progress'

export interface Project {
  id: string
  name: string
  path: string
  type: ProjectType
  description: string
  category: string
  favorite: boolean
  archived: boolean
  stack: string[]
  createdAt: number
  updatedAt: number
  lastOpenedAt: number | null
}

// ---------------------------------------------------------------- analysis

export type SectionId =
  | 'overview'
  | 'preview'
  | 'frontend'
  | 'backend'
  | 'database'
  | 'api'
  | 'design-system'
  | 'assets'
  | 'auth'
  | 'integrations'
  | 'security'
  | 'testing'
  | 'deployment'
  | 'dependencies'
  | 'memory'

export interface Evidence {
  /** Project-relative file that supports the finding. */
  file: string
  detail?: string
}

export interface Finding {
  id: string
  severity: 'info' | 'warning' | 'error'
  title: string
  detail: string
  section: SectionId
  /** verified = deterministic analysis; assumption = AI interpretation. */
  source: 'verified' | 'assumption'
  evidence: Evidence[]
}

export interface Technology {
  name: string
  category: 'language' | 'framework' | 'library' | 'styling' | 'database' | 'auth' | 'testing' | 'tooling' | 'deployment' | 'runtime'
  version?: string
  evidence: Evidence[]
}

export interface ProjectSection {
  id: SectionId
  label: string
  status: StatusTone
  summary: string
  /** false = feature belongs to a later roadmap phase; UI must label it as such. */
  implemented: boolean
  evidence: Evidence[]
}

export interface RouteInfo {
  path: string
  file: string
  kind: 'page' | 'api' | 'static'
}

export interface ApiEndpoint {
  method: string
  path: string
  file: string
  line: number
}

export interface DevCommand {
  kind: 'npm-script' | 'static'
  /** For npm-script: the script name (dev/start). */
  script?: string
  packageManager?: 'npm' | 'pnpm' | 'yarn' | 'bun'
  framework?: string
  expectedPort?: number
  needsInstall: boolean
  /** Directory relative to the project root that holds index.html (static) or package.json. */
  root: string
}

export interface ProjectComponent {
  id: string
  type: 'web-app' | 'frontend' | 'backend' | 'database' | 'api' | 'auth' | 'tests' | 'deployment' | 'static-site'
  name: string
  description: string
  technologies: string[]
  files: string[]
  dependsOn: string[]
  status: StatusTone
}

export interface ProjectAnalysis {
  projectId: string
  analyzedAt: number
  durationMs: number
  fileCount: number
  truncated: boolean
  detectedType: ProjectType
  languages: { name: string; files: number }[]
  technologies: Technology[]
  sections: ProjectSection[]
  components: ProjectComponent[]
  routes: RouteInfo[]
  apiEndpoints: ApiEndpoint[]
  scripts: Record<string, string>
  dependencies: { name: string; version: string; dev: boolean }[]
  envVarNames: string[]
  devCommand: DevCommand | null
  testFiles: string[]
  assets: { file: string; kind: 'image' | 'font' | 'video' | 'icon' }[]
  designTokens: { name: string; value: string; file: string }[]
  findings: Finding[]
}

// ---------------------------------------------------------------- AI

export type ProviderKind = 'ollama' | 'openai-compatible' | 'openai' | 'anthropic' | 'gemini'

/** Cloud providers KAIIDE knows by name. Each needs its own API key; none is required. */
export const CLOUD_PROVIDER_KINDS = ['openai', 'anthropic', 'gemini'] as const

export interface ProviderConfig {
  id: string
  kind: ProviderKind
  name: string
  baseUrl: string
  enabled: boolean
  /** Required for non-loopback endpoints before project content is sent. */
  allowProjectContext: boolean
  hasApiKey: boolean
}

export interface ModelCapabilities {
  tools: boolean
  vision: boolean
  embedding: boolean
  reasoning: boolean
  coding: boolean
  /** live = reported by the provider; registry = from KAIIDE's capability registry. */
  source: 'live' | 'registry' | 'unknown'
}

export interface ModelInfo {
  id: string
  /** What to store as the chosen model: the bare name for Ollama, "providerId::name" otherwise. */
  ref: string
  providerId: string
  name: string
  sizeBytes: number | null
  family: string | null
  parameterSize: string | null
  quantization: string | null
  contextLength: number | null
  capabilities: ModelCapabilities
  loaded: boolean
  vramBytes: number | null
}

export interface RegistryEntry {
  pattern: string
  label: string
  kind: 'code' | 'general' | 'reasoning' | 'embedding' | 'vision'
  coding: number // 0-3 qualitative
  tools: boolean
  vision: boolean
  reasoning: boolean
  contextWindow: number
  notes: string
}

export interface ModelSuggestion {
  name: string
  label: string
  kind: RegistryEntry['kind']
  approxSizeGB: number
  fit: 'fits' | 'tight' | 'too-large'
  reason: string
}

export interface ProviderStatus {
  providerId: string
  reachable: boolean
  version: string | null
  error: string | null
  checkedAt: number
}

export interface PullProgress {
  model: string
  status: string
  completed: number | null
  total: number | null
  done: boolean
  error: string | null
}

// ---------------------------------------------------------------- agent & chat

export type AgentMode = 'ask' | 'plan' | 'build' | 'review'

export type PermissionLevel = 'read' | 'edit' | 'command' | 'network' | 'browser' | 'database' | 'external'
export type PermissionDecision = 'allow' | 'ask' | 'deny'
export type PermissionPolicy = Record<PermissionLevel, PermissionDecision>

export interface ContextTag {
  kind: 'section' | 'element' | 'file' | 'route'
  id: string
  label: string
  /** Element tags carry the inspected element payload. */
  element?: InspectedElement
}

export interface Attachment {
  name: string
  mime: string
  /** base64 for images, utf-8 text for text files */
  data: string
  kind: 'image' | 'text'
}

export type ToolStatus = 'pending' | 'awaiting_approval' | 'running' | 'done' | 'failed' | 'rejected' | 'cancelled'

export interface ToolActivity {
  id: string
  tool: string
  title: string
  permission: PermissionLevel
  status: ToolStatus
  startedAt: number
  finishedAt: number | null
  /** Human readable outcome. */
  summary: string | null
  /** Raw input/output for the optional developer view. */
  input: unknown
  output: string | null
  changedFiles: string[]
}

export interface ApprovalRequest {
  id: string
  conversationId: string
  activityId: string
  tool: string
  permission: PermissionLevel
  title: string
  detail: string
  /** Optional unified diff / command preview for advanced users. */
  preview: string | null
  destructive: boolean
  createdAt: number
}

export interface FileChange {
  file: string
  kind: 'created' | 'modified' | 'deleted'
  additions: number
  deletions: number
}

export interface ChangeSummary {
  checkpointId: string | null
  files: FileChange[]
}

export type MessageStatus = 'streaming' | 'complete' | 'error' | 'cancelled'

export interface ChatMessage {
  id: string
  conversationId: string
  role: 'user' | 'assistant'
  content: string
  mode: AgentMode
  model: string | null
  context: ContextTag[]
  attachments: { name: string; mime: string; kind: 'image' | 'text' }[]
  activities: ToolActivity[]
  changes: ChangeSummary | null
  status: MessageStatus
  error: string | null
  stats: { tokens: number; tokensPerSecond: number | null } | null
  createdAt: number
}

export interface Conversation {
  id: string
  projectId: string
  title: string
  createdAt: number
  updatedAt: number
}

// ---------------------------------------------------------------- runtime / preview

export type ProcessStatus = 'starting' | 'installing' | 'running' | 'stopped' | 'exited' | 'error'

export interface RuntimeProcess {
  id: string
  projectId: string
  kind: 'dev-server' | 'static-server' | 'command'
  label: string
  command: string
  status: ProcessStatus
  url: string | null
  port: number | null
  pid: number | null
  startedAt: number
  exitCode: number | null
  error: string | null
}

export interface LogLine {
  processId: string
  stream: 'stdout' | 'stderr' | 'system'
  text: string
  at: number
}

export interface PreviewState {
  url: string | null
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  error: string | null
  inspecting: boolean
}

export interface ConsoleEntry {
  level: 'log' | 'info' | 'warning' | 'error' | 'debug'
  message: string
  source: string
  line: number
  at: number
}

export interface InspectedElement {
  tag: string
  id: string | null
  classes: string[]
  text: string
  selector: string
  route: string
  url: string
  rect: { x: number; y: number; width: number; height: number }
  styles: Record<string, string>
  attributes: Record<string, string>
  accessibility: { role: string | null; name: string | null }
  /** Component name only when framework dev metadata exposes it. */
  component: { name: string; framework: string; file: string | null } | null
  /** Filled by main: files that contain the element's id/classes/text. Labelled as text matches. */
  sourceCandidates: { file: string; line: number; reason: string }[]
}

export interface Checkpoint {
  id: string
  projectId: string
  ref: string
  commit: string
  message: string
  createdAt: number
  source: 'agent' | 'user' | 'restore-safety' | 'project-created'
}

export interface GitInfo {
  isRepo: boolean
  branch: string | null
  changedFiles: { file: string; status: string }[]
  gitAvailable: boolean
}

// ---------------------------------------------------------------- hardware & environment

export interface HardwareSnapshot {
  cpuModel: string
  cpuCores: number
  cpuUsagePercent: number | null
  memoryTotal: number
  memoryUsed: number
  storageFree: number | null
  storageTotal: number | null
  gpu: { name: string; utilizationPercent: number | null; memoryUsed: number | null; memoryTotal: number | null } | null
  gpuNote: string
  platform: string
  arch: string
}

export interface ToolchainInfo {
  name: string
  command: string
  version: string | null
  available: boolean
}

// ---------------------------------------------------------------- settings

export type ThemePreference = 'light' | 'dark' | 'system'
export type Language = 'en' | 'de' | 'fa'

export interface AppSettings {
  theme: ThemePreference
  language: Language
  providers: ProviderConfig[]
  activeProviderId: string
  modelPerMode: Partial<Record<AgentMode, string>>
  defaultModel: string | null
  contextWindow: number
  temperature: number
  permissions: PermissionPolicy
  trustedCommands: string[]
  offlineMode: boolean
  telemetry: false
  agent: { maxSteps: number; maxToolRetries: number; commandTimeoutSec: number }
  developerMode: boolean
  projectsDir: string | null
}

export interface AppInfo {
  version: string
  platform: string
  arch: string
  electron: string
  node: string
  userDataPath: string
}
