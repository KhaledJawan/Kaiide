import { BrowserWindow, WebContentsView, session, ipcMain, type IpcMainEvent } from 'electron'
import { promises as fsp } from 'node:fs'
import { join } from 'node:path'
import type { ConsoleEntry, InspectedElement, PreviewState } from '@shared/types'
import { inspectedElementSchema } from '@shared/ipc'
import type { EventBus } from '../../lib/events'
import { UserError } from '../../lib/errors'
import type { PreviewProbe } from '../agent/tools/types'
import { INSPECTOR_SCRIPT } from './inspector-script'
import { findSourceCandidates } from './source-map'

// Preview Engine: one WebContentsView per KAIIDE window showing the real running product.
// The view is sandboxed, has no Node.js, uses its own session partition, and only navigates
// to http(s) URLs.

const PARTITION = 'persist:kaiide-preview'

interface Slot {
  win: BrowserWindow
  view: WebContentsView | null
  projectId: string | null
  state: PreviewState
  console: ConsoleEntry[]
  visible: boolean
  /** Selector of the element the user selected, re-read after a reload so the panel never shows stale styles. */
  selected: string | null
}

export class PreviewManager implements PreviewProbe {
  private slots = new Map<number, Slot>() // key: window webContents id
  private sessionReady = false

  constructor(
    private readonly bus: EventBus,
    private readonly preloadPath: string,
    private readonly screenshotDir: string,
    private readonly projectRoot: (projectId: string) => string | null
  ) {
    ipcMain.on('kaiide:preview-element', (e, json) => void this.onElement(e, json))
    ipcMain.on('kaiide:preview-cancel', (e) => {
      const slot = this.slotForView(e.sender.id)
      if (slot) this.setState(slot, { inspecting: false })
    })
  }

  private prepareSession(): void {
    if (this.sessionReady) return
    this.sessionReady = true
    const s = session.fromPartition(PARTITION)
    s.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
    s.setPermissionCheckHandler(() => false)
    s.on('will-download', (e) => e.preventDefault())
  }

  register(win: BrowserWindow): void {
    const key = win.webContents.id
    this.slots.set(key, {
      win,
      view: null,
      projectId: null,
      state: { url: null, title: '', loading: false, canGoBack: false, canGoForward: false, error: null, inspecting: false },
      console: [],
      visible: false,
      selected: null
    })
    win.on('closed', () => {
      const slot = this.slots.get(key)
      if (slot?.view && !slot.view.webContents.isDestroyed()) slot.view.webContents.close()
      this.slots.delete(key)
    })
  }

  private slot(senderId: number): Slot {
    const s = this.slots.get(senderId)
    if (!s) throw new UserError('Preview is not available in this window')
    return s
  }

  private slotForView(viewWcId: number): Slot | undefined {
    return [...this.slots.values()].find((s) => s.view?.webContents.id === viewWcId)
  }

  private send(slot: Slot, ev: Parameters<EventBus['emit']>[0]): void {
    if (!slot.win.isDestroyed()) slot.win.webContents.send('kaiide:event', ev)
  }

  private setState(slot: Slot, patch: Partial<PreviewState>): void {
    slot.state = { ...slot.state, ...patch }
    this.send(slot, { type: 'preview:state', state: slot.state })
  }

  private ensureView(slot: Slot): WebContentsView {
    if (slot.view && !slot.view.webContents.isDestroyed()) return slot.view
    this.prepareSession()
    const view = new WebContentsView({
      webPreferences: {
        partition: PARTITION,
        preload: this.preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        spellcheck: false
      }
    })
    view.setBackgroundColor('#ffffff')
    const wc = view.webContents
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) void wc.loadURL(url)
      return { action: 'deny' }
    })
    wc.on('will-navigate', (e, url) => {
      if (!/^https?:/i.test(url)) e.preventDefault()
    })
    const nav = (): void =>
      this.setState(slot, {
        url: wc.getURL() || null,
        title: wc.getTitle(),
        canGoBack: wc.navigationHistory.canGoBack(),
        canGoForward: wc.navigationHistory.canGoForward()
      })
    wc.on('did-start-loading', () => this.setState(slot, { loading: true, error: null }))
    wc.on('did-stop-loading', () => {
      this.setState(slot, { loading: false })
      nav()
      if (slot.state.inspecting) void this.applyInspector(slot, true)
    })
    wc.on('did-navigate', () => {
      slot.console = []
      nav()
    })
    wc.on('did-navigate-in-page', nav)
    wc.on('page-title-updated', nav)
    wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      if (isMainFrame && code !== -3) this.setState(slot, { loading: false, error: `${desc} (${code}) loading ${url}` })
    })
    wc.on('render-process-gone', (_e, details) => this.setState(slot, { error: `The page crashed (${details.reason})` }))
    wc.on('console-message', (...args: unknown[]) => {
      // Electron >= 35 passes one event object; older versions pass positional arguments.
      const ev = args[0] as { level?: string | number; message?: string; lineNumber?: number; sourceId?: string }
      const levelRaw = ev.level ?? (args[1] as number)
      const levels = ['debug', 'info', 'warning', 'error'] as const
      const level: ConsoleEntry['level'] = typeof levelRaw === 'number' ? (levels[levelRaw] ?? 'log') : (['debug', 'info', 'warning', 'error'].includes(String(levelRaw)) ? (String(levelRaw) as ConsoleEntry['level']) : 'log')
      const entry: ConsoleEntry = {
        level,
        message: String(ev.message ?? args[2] ?? '').slice(0, 4000),
        source: String(ev.sourceId ?? args[4] ?? ''),
        line: Number(ev.lineNumber ?? args[3] ?? 0),
        at: Date.now()
      }
      slot.console.push(entry)
      if (slot.console.length > 500) slot.console.splice(0, slot.console.length - 500)
      this.send(slot, { type: 'preview:console', entry })
    })
    slot.view = view
    return view
  }

  attach(senderId: number, projectId: string | null): void {
    const slot = this.slot(senderId)
    if (slot.projectId !== projectId) {
      slot.projectId = projectId
      if (slot.view && !slot.view.webContents.isDestroyed()) {
        void slot.view.webContents.loadURL('about:blank')
      }
      slot.console = []
      this.setState(slot, { url: null, title: '', error: null, inspecting: false, canGoBack: false, canGoForward: false })
    }
  }

  setBounds(senderId: number, bounds: { x: number; y: number; width: number; height: number } | null, viewport: { preset: string; width: number; height: number }): void {
    const slot = this.slot(senderId)
    if (!bounds || bounds.width < 10 || bounds.height < 10) {
      if (slot.view && slot.visible) {
        slot.win.contentView.removeChildView(slot.view)
        slot.visible = false
      }
      return
    }
    const view = this.ensureView(slot)
    if (!slot.visible) {
      slot.win.contentView.addChildView(view)
      slot.visible = true
    }
    view.setBounds(bounds)
    const wc = view.webContents
    if (viewport.preset === 'desktop') {
      wc.disableDeviceEmulation()
    } else {
      const scale = Math.min(1, bounds.width / viewport.width)
      wc.enableDeviceEmulation({
        screenPosition: viewport.preset === 'mobile' || viewport.preset === 'tablet' ? 'mobile' : 'desktop',
        screenSize: { width: viewport.width, height: viewport.height },
        viewPosition: { x: 0, y: 0 },
        deviceScaleFactor: 0,
        viewSize: { width: viewport.width, height: Math.round(bounds.height / scale) },
        scale
      })
    }
  }

  async navigate(senderId: number, rawUrl: string): Promise<void> {
    const slot = this.slot(senderId)
    let url = rawUrl.trim()
    if (!/^[a-z]+:\/\//i.test(url)) url = /^(localhost|127\.0\.0\.1)(:|\/|$)/.test(url) ? `http://${url}` : `https://${url}`
    if (!/^https?:\/\//i.test(url)) throw new UserError('Only http and https pages can be previewed')
    const view = this.ensureView(slot)
    this.setState(slot, { error: null })
    try {
      await view.webContents.loadURL(url)
    } catch (err) {
      // did-fail-load already reports the reason; ERR_ABORTED is a normal redirect.
      if (!String((err as Error).message).includes('ERR_ABORTED')) this.setState(slot, { error: (err as Error).message })
    }
  }

  back(senderId: number): void {
    this.slot(senderId).view?.webContents.navigationHistory.goBack()
  }

  forward(senderId: number): void {
    this.slot(senderId).view?.webContents.navigationHistory.goForward()
  }

  reload(senderId: number): void {
    this.slot(senderId).view?.webContents.reloadIgnoringCache()
  }

  state(senderId: number): PreviewState {
    return this.slot(senderId).state
  }

  consoleEntries(senderId: number): ConsoleEntry[] {
    return this.slot(senderId).console
  }

  devtools(senderId: number): void {
    this.slot(senderId).view?.webContents.openDevTools({ mode: 'detach' })
  }

  async screenshot(senderId: number): Promise<{ dataUrl: string; path: string } | null> {
    const slot = this.slot(senderId)
    if (!slot.view || !slot.state.url) return null
    const image = await slot.view.webContents.capturePage()
    await fsp.mkdir(this.screenshotDir, { recursive: true })
    const file = join(this.screenshotDir, `preview-${Date.now()}.png`)
    await fsp.writeFile(file, image.toPNG())
    return { dataUrl: image.toDataURL(), path: file }
  }

  async inspectMode(senderId: number, enabled: boolean): Promise<void> {
    const slot = this.slot(senderId)
    this.setState(slot, { inspecting: enabled })
    await this.applyInspector(slot, enabled)
  }

  private async applyInspector(slot: Slot, enabled: boolean): Promise<void> {
    const wc = slot.view?.webContents
    if (!wc || wc.isDestroyed() || !slot.state.url) return
    try {
      await wc.executeJavaScript(INSPECTOR_SCRIPT)
      await wc.executeJavaScript(`window.__kaiideInspector && window.__kaiideInspector.set(${enabled ? 'true' : 'false'})`)
    } catch (err) {
      console.warn('[preview] inspector injection failed', err)
    }
  }

  /** Select an element by CSS selector (used by tests and "select again" actions). */
  async selectBySelector(senderId: number, selector: string): Promise<boolean> {
    const slot = this.slot(senderId)
    const wc = slot.view?.webContents
    if (!wc) return false
    await wc.executeJavaScript(INSPECTOR_SCRIPT)
    return Boolean(await wc.executeJavaScript(`window.__kaiideInspector.select(${JSON.stringify(selector)})`))
  }

  private async onElement(e: IpcMainEvent, json: unknown): Promise<void> {
    const slot = this.slotForView(e.sender.id)
    if (!slot || typeof json !== 'string') return
    let data: unknown
    try {
      data = JSON.parse(json)
    } catch {
      return
    }
    const parsed = inspectedElementSchema.safeParse(data)
    if (!parsed.success) return
    const element: InspectedElement = parsed.data
    const root = slot.projectId ? this.projectRoot(slot.projectId) : null
    if (root) {
      element.sourceCandidates = await findSourceCandidates(root, element).catch(() => [])
      if (element.component?.file) {
        // Only keep a component file when it resolves inside the project.
        const f = element.component.file.replace(/\\/g, '/')
        const r = root.replace(/\\/g, '/')
        element.component.file = f.startsWith(r + '/') ? f.slice(r.length + 1) : f.startsWith('/') ? null : f
      }
    }
    slot.selected = element.selector
    this.send(slot, { type: 'preview:element', element })
  }

  /** After the page reloads, read the selected element again, or tell the UI it is gone. */
  private refreshSelectionAfterLoad(slot: Slot): void {
    const wc = slot.view?.webContents
    const selector = slot.selected
    if (!wc || !selector) return
    wc.once('did-finish-load', () => {
      void (async () => {
        try {
          await wc.executeJavaScript(INSPECTOR_SCRIPT)
          const found = Boolean(await wc.executeJavaScript(`window.__kaiideInspector.select(${JSON.stringify(selector)})`))
          if (!found) {
            slot.selected = null
            this.send(slot, { type: 'preview:elementCleared' })
          }
        } catch {
          slot.selected = null
          this.send(slot, { type: 'preview:elementCleared' })
        }
      })()
    })
  }

  // ---- PreviewProbe for the agent ----
  private slotForProject(projectId: string): Slot | undefined {
    return [...this.slots.values()].find((s) => s.projectId === projectId)
  }

  async open(projectId: string, url: string): Promise<void> {
    const slot = this.slotForProject(projectId)
    if (!slot) return
    const view = this.ensureView(slot)
    const current = view.webContents.getURL()
    this.refreshSelectionAfterLoad(slot)
    if (current.startsWith(url) && current !== 'about:blank') view.webContents.reload()
    else await view.webContents.loadURL(url).catch(() => undefined)
    this.send(slot, { type: 'preview:state', state: slot.state })
  }

  async inspect(projectId: string): Promise<{ url: string | null; title: string; console: ConsoleEntry[]; text: string } | null> {
    const slot = this.slotForProject(projectId)
    const wc = slot?.view?.webContents
    if (!slot || !wc || wc.isDestroyed() || !slot.state.url || slot.state.url === 'about:blank') return null
    // Read text in an isolated world so page scripts cannot tamper with the getter.
    const text = (await wc
      .executeJavaScriptInIsolatedWorld(1999, [{ code: 'document.body ? document.body.innerText.slice(0, 8000) : ""' }])
      .catch(() => '')) as string
    return { url: slot.state.url, title: slot.state.title, console: slot.console.slice(-50), text: String(text ?? '') }
  }

  reloadProject(projectId: string): void {
    for (const slot of this.slots.values()) {
      if (slot.projectId === projectId && slot.view && slot.state.url && slot.state.url !== 'about:blank') {
        this.refreshSelectionAfterLoad(slot)
        slot.view.webContents.reload()
      }
    }
  }

  /** For tests: the URL loaded in a window's preview. */
  currentUrl(senderId: number): string | null {
    return this.slots.get(senderId)?.view?.webContents.getURL() ?? null
  }
}
