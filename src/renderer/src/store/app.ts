import { create } from 'zustand'
import type { AppEvent } from '@shared/ipc'
import type {
  AgentMode,
  AppInfo,
  AppSettings,
  ApprovalRequest,
  Attachment,
  ChatMessage,
  Checkpoint,
  ConsoleEntry,
  ContextTag,
  Conversation,
  GitInfo,
  InspectedElement,
  LogLine,
  ModelInfo,
  PreviewState,
  Project,
  ProjectAnalysis,
  ProviderStatus,
  PullProgress,
  RuntimeProcess,
  SectionId
} from '@shared/types'
import { invoke, onEvent } from '../lib/api'

export type Screen = 'projects' | 'workspace' | 'settings'
export type SettingsTab = 'models' | 'appearance' | 'language' | 'permissions' | 'environments' | 'privacy' | 'advanced' | 'mcp' | 'browser' | 'shortcuts'

interface Toast {
  id: number
  text: string
  tone: 'error' | 'info'
}

interface AppState {
  ready: boolean
  info: AppInfo | null
  settings: AppSettings | null
  screen: Screen
  settingsTab: SettingsTab
  projects: Project[]
  projectId: string | null
  analysis: ProjectAnalysis | null
  section: SectionId
  conversations: Conversation[]
  conversationId: string | null
  messages: Record<string, ChatMessage[]>
  busy: Record<string, boolean>
  approvals: ApprovalRequest[]
  processes: RuntimeProcess[]
  logs: Record<string, LogLine[]>
  preview: PreviewState
  console: ConsoleEntry[]
  element: InspectedElement | null
  contextTags: ContextTag[]
  mode: AgentMode
  models: ModelInfo[]
  /** Chat models from every provider that is on (local and cloud), for the model picker. */
  allModels: ModelInfo[]
  modelErrors: { providerId: string; name: string; error: string }[]
  aiStatus: ProviderStatus | null
  pulls: Record<string, PullProgress>
  checkpoints: Checkpoint[]
  git: GitInfo | null
  overlays: number
  toasts: Toast[]
  draft: string

  init(): Promise<void>
  toast(text: string, tone?: Toast['tone']): void
  run<T>(p: Promise<T>): Promise<T | undefined>
  setScreen(s: Screen): void
  openSettings(tab?: SettingsTab): void
  refreshProjects(): Promise<void>
  openProject(id: string): Promise<void>
  closeProject(): void
  setSection(id: SectionId): void
  refreshModels(): Promise<void>
  refreshProjectData(): Promise<void>
  selectConversation(id: string): Promise<void>
  newConversation(): Promise<void>
  setMode(m: AgentMode): void
  setModel(name: string): Promise<void>
  currentModel(): string | null
  addContext(tag: ContextTag): void
  removeContext(kind: ContextTag['kind'], id: string): void
  send(text: string, attachments: Attachment[]): Promise<void>
  retry(): Promise<void>
  stop(): Promise<void>
  approve(id: string, approve: boolean, remember: boolean): Promise<void>
  updateSettings(patch: Partial<AppSettings>): Promise<void>
  pushOverlay(): void
  popOverlay(): void
  setDraft(t: string): void
}

const emptyPreview: PreviewState = { url: null, title: '', loading: false, canGoBack: false, canGoForward: false, error: null, inspecting: false }
let toastSeq = 0

export const useApp = create<AppState>((set, get) => ({
  ready: false,
  info: null,
  settings: null,
  screen: 'projects',
  settingsTab: 'models',
  projects: [],
  projectId: null,
  analysis: null,
  section: 'overview',
  conversations: [],
  conversationId: null,
  messages: {},
  busy: {},
  approvals: [],
  processes: [],
  logs: {},
  preview: emptyPreview,
  console: [],
  element: null,
  contextTags: [],
  mode: 'build',
  models: [],
  allModels: [],
  modelErrors: [],
  aiStatus: null,
  pulls: {},
  checkpoints: [],
  git: null,
  overlays: 0,
  toasts: [],
  draft: '',

  async init() {
    onEvent(handleEvent)
    const [info, settings, projects, approvals] = await Promise.all([invoke('app:info'), invoke('settings:get'), invoke('projects:list'), invoke('agent:pendingApprovals')])
    set({ info, settings, projects, approvals, ready: true })
    void invoke('ai:status').then((aiStatus) => set({ aiStatus })).catch(() => undefined)
    void get().refreshModels()
    const params = new URLSearchParams(window.location.search)
    const pid = params.get('project')
    if (pid) await get().openProject(pid)
  },

  toast(text, tone = 'error') {
    const id = ++toastSeq
    set((s) => ({ toasts: [...s.toasts, { id, text, tone }] }))
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 6000)
  },

  async run(p) {
    try {
      return await p
    } catch (err) {
      get().toast((err as Error).message)
      return undefined
    }
  },

  setScreen(screen) {
    set({ screen })
  },
  openSettings(tab) {
    set({ screen: 'settings', settingsTab: tab ?? get().settingsTab })
  },

  async refreshProjects() {
    set({ projects: await invoke('projects:list') })
  },

  async openProject(id) {
    const project = await get().run(invoke('projects:open', { id }))
    if (!project) return
    set({
      projectId: id,
      screen: 'workspace',
      analysis: null,
      section: 'overview',
      conversations: [],
      conversationId: null,
      contextTags: [],
      element: null,
      console: [],
      preview: emptyPreview,
      processes: [],
      checkpoints: [],
      git: null
    })
    await get().refreshProjectData()
    const convs = get().conversations
    if (convs[0]) await get().selectConversation(convs[0].id)
    else await get().newConversation()
  },

  closeProject() {
    void invoke('preview:attach', { projectId: null })
    set({ projectId: null, screen: 'projects', analysis: null })
    void get().refreshProjects()
  },

  setSection(section) {
    set({ section })
  },

  async refreshModels() {
    try {
      const models = await invoke('ai:models', {})
      set({ models })
      const s = get().settings
      if (s && !s.defaultModel && models.length) {
        const preferred = models.find((m) => m.capabilities.tools && m.capabilities.coding) ?? models.find((m) => !m.capabilities.embedding) ?? models[0]!
        await get().updateSettings({ defaultModel: preferred.name })
      }
    } catch {
      set({ models: [] })
    }
    try {
      const all = await invoke('ai:allModels')
      set({ allModels: all.models.filter((m) => !m.capabilities.embedding), modelErrors: all.errors })
    } catch {
      set({ allModels: get().models, modelErrors: [] })
    }
  },

  async refreshProjectData() {
    const pid = get().projectId
    if (!pid) return
    const [analysis, conversations, processes, checkpoints, git] = await Promise.all([
      invoke('analysis:get', { projectId: pid }),
      invoke('conversations:list', { projectId: pid }),
      invoke('runtime:list', { projectId: pid }),
      invoke('git:checkpoints', { projectId: pid }),
      invoke('git:info', { projectId: pid }).catch(() => null)
    ])
    if (get().projectId !== pid) return
    set({ analysis: analysis ?? get().analysis, conversations, processes, checkpoints, git })
    if (!analysis) void invoke('analysis:rescan', { projectId: pid }).then((a) => get().projectId === pid && set({ analysis: a })).catch(() => undefined)
  },

  async selectConversation(id) {
    set({ conversationId: id })
    const msgs = await invoke('conversations:messages', { conversationId: id })
    set((s) => ({ messages: { ...s.messages, [id]: msgs } }))
  },

  async newConversation() {
    const pid = get().projectId
    if (!pid) return
    const c = await get().run(invoke('conversations:create', { projectId: pid }))
    if (!c) return
    set((s) => ({ conversations: [c, ...s.conversations], conversationId: c.id, messages: { ...s.messages, [c.id]: [] } }))
  },

  setMode(mode) {
    set({ mode })
  },

  currentModel() {
    const s = get().settings
    if (!s) return null
    return s.modelPerMode[get().mode] ?? s.defaultModel
  },

  async setModel(name) {
    await get().updateSettings({ defaultModel: name })
  },

  addContext(tag) {
    set((s) => ({ contextTags: [...s.contextTags.filter((t) => !(t.kind === tag.kind && (t.id === tag.id || tag.kind === 'element'))), tag] }))
  },

  removeContext(kind, id) {
    set((s) => ({ contextTags: s.contextTags.filter((t) => !(t.kind === kind && t.id === id)), element: kind === 'element' ? null : s.element }))
  },

  async send(text, attachments) {
    const { conversationId, mode, contextTags } = get()
    const model = get().currentModel()
    if (!conversationId) return
    if (!model) {
      get().toast('Choose an AI model first. Open Settings > AI models to download one.')
      return
    }
    await get().run(invoke('agent:send', { conversationId, text, mode, model, context: contextTags, attachments }))
    // Element context is per request; sections stay selected.
    set((s) => ({ contextTags: s.contextTags.filter((t) => t.kind !== 'element') }))
  },

  async retry() {
    const { conversationId } = get()
    const model = get().currentModel()
    if (!conversationId || !model) return
    await get().run(invoke('agent:retry', { conversationId, model }))
    await get().selectConversation(conversationId)
  },

  async stop() {
    const id = get().conversationId
    if (id) await invoke('agent:cancel', { conversationId: id })
  },

  async approve(id, approve, remember) {
    await get().run(invoke('agent:approve', { approvalId: id, decision: approve ? 'approve' : 'reject', rememberForSession: remember }))
  },

  async updateSettings(patch) {
    const settings = await get().run(invoke('settings:update', patch as never))
    if (settings) set({ settings })
  },

  pushOverlay() {
    set((s) => ({ overlays: s.overlays + 1 }))
  },
  popOverlay() {
    set((s) => ({ overlays: Math.max(0, s.overlays - 1) }))
  },
  setDraft(draft) {
    set({ draft })
  }
}))

function upsertMessage(list: ChatMessage[] | undefined, m: ChatMessage): ChatMessage[] {
  const arr = list ? [...list] : []
  const idx = arr.findIndex((x) => x.id === m.id)
  if (idx >= 0) arr[idx] = m
  else arr.push(m)
  return arr
}

function handleEvent(e: AppEvent): void {
  const s = useApp.getState()
  switch (e.type) {
    case 'message:update':
      useApp.setState((st) => ({ messages: { ...st.messages, [e.message.conversationId]: upsertMessage(st.messages[e.message.conversationId], e.message) } }))
      break
    case 'message:delta':
      useApp.setState((st) => {
        const list = st.messages[e.conversationId]
        if (!list) return {}
        return { messages: { ...st.messages, [e.conversationId]: list.map((m) => (m.id === e.messageId ? { ...m, content: m.content + e.delta } : m)) } }
      })
      break
    case 'agent:busy':
      useApp.setState((st) => ({ busy: { ...st.busy, [e.conversationId]: e.busy } }))
      if (!e.busy && s.projectId) {
        void invoke('conversations:list', { projectId: s.projectId }).then((conversations) => useApp.setState({ conversations }))
        void invoke('git:info', { projectId: s.projectId }).then((git) => useApp.setState({ git })).catch(() => undefined)
      }
      break
    case 'approval:request':
      useApp.setState((st) => ({ approvals: [...st.approvals, e.request] }))
      break
    case 'approval:resolved':
      useApp.setState((st) => ({ approvals: st.approvals.filter((a) => a.id !== e.approvalId) }))
      break
    case 'analysis:updated':
      if (e.analysis.projectId === s.projectId) useApp.setState({ analysis: e.analysis })
      break
    case 'runtime:process':
      if (e.process.projectId === s.projectId) {
        useApp.setState((st) => {
          const others = st.processes.filter((p) => p.id !== e.process.id)
          return { processes: [...others, e.process].sort((a, b) => a.startedAt - b.startedAt) }
        })
      }
      break
    case 'runtime:log':
      useApp.setState((st) => {
        const prev = st.logs[e.line.processId] ?? []
        const next = prev.length > 1500 ? [...prev.slice(-1000), e.line] : [...prev, e.line]
        return { logs: { ...st.logs, [e.line.processId]: next } }
      })
      break
    case 'preview:state':
      useApp.setState({ preview: e.state })
      break
    case 'preview:console':
      useApp.setState((st) => ({ console: [...st.console.slice(-300), e.entry] }))
      break
    case 'preview:element':
      useApp.setState({ element: e.element })
      s.addContext({ kind: 'element', id: e.element.selector, label: e.element.component?.name ?? `${e.element.tag}${e.element.id ? '#' + e.element.id : e.element.classes[0] ? '.' + e.element.classes[0] : ''}`, element: e.element })
      break
    case 'preview:elementCleared':
      useApp.setState((st) => ({ element: null, contextTags: st.contextTags.filter((t) => t.kind !== 'element') }))
      break
    case 'ai:pull':
      useApp.setState((st) => ({ pulls: { ...st.pulls, [e.progress.model]: e.progress } }))
      if (e.progress.done) {
        if (e.progress.error && e.progress.status !== 'cancelled') s.toast(`Download of ${e.progress.model} failed: ${e.progress.error}`)
        void s.refreshModels()
      }
      break
    case 'ai:status':
      useApp.setState({ aiStatus: e.status })
      break
    case 'checkpoints:updated':
      if (e.projectId === s.projectId) void invoke('git:checkpoints', { projectId: e.projectId }).then((checkpoints) => useApp.setState({ checkpoints }))
      break
    case 'projects:updated':
      void s.refreshProjects()
      break
    case 'settings:updated':
      useApp.setState({ settings: e.settings })
      break
  }
}
