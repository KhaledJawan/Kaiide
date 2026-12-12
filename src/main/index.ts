import { app, BrowserWindow, nativeTheme, safeStorage, session, shell, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { createServices, type Services } from './services'
import { registerIpc } from './ipc/router'
import { PreviewManager } from './modules/preview/preview'

// Desktop Shell: window lifecycle, Electron security settings and wiring of services.

if (process.env.KAIIDE_USER_DATA) app.setPath('userData', process.env.KAIIDE_USER_DATA)
app.setName('KAIIDE')
if (process.platform === 'win32') app.setAppUserModelId('dev.kaiide.studio')

let services: Services | null = null
let preview: PreviewManager | null = null
const windows = new Set<BrowserWindow>()
const rendererUrl = process.env.ELECTRON_RENDERER_URL

function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win || !windows.has(win)) return false
  const url = event.senderFrame?.url ?? ''
  if (rendererUrl && url.startsWith(rendererUrl)) return true
  return url.startsWith('file://')
}

function createWindow(projectId?: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 620,
    show: false,
    title: 'KAIIDE',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0A0A0B' : '#F4F4F5',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: true
    }
  })
  windows.add(win)
  preview!.register(win)
  win.on('closed', () => windows.delete(win))
  win.once('ready-to-show', () => win.show())
  // The UI never navigates away or opens windows; external https links go to the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (!(rendererUrl && url.startsWith(rendererUrl))) e.preventDefault()
  })
  const query = projectId ? `?project=${encodeURIComponent(projectId)}` : ''
  if (rendererUrl) void win.loadURL(rendererUrl + query)
  else void win.loadFile(join(__dirname, '../renderer/index.html'), projectId ? { query: { project: projectId } } : undefined)
  return win
}

app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (e) => e.preventDefault())
})

const gotLock = process.env.KAIIDE_USER_DATA ? true : app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const w = [...windows][0]
    if (w) {
      if (w.isMinimized()) w.restore()
      w.focus()
    }
  })

  void app.whenReady().then(() => {
    // Content Security Policy for KAIIDE's own UI (not for previewed sites).
    session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
      const isApp = details.url.startsWith('file://') || (rendererUrl && details.url.startsWith(rendererUrl))
      if (!isApp) return cb({ responseHeaders: details.responseHeaders })
      cb({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            rendererUrl
              ? "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws:"
              : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:"
          ]
        }
      })
    })
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'clipboard-sanitized-write'))

    services = createServices({
      dataDir: app.getPath('userData'),
      ollamaUrl: process.env.KAIIDE_OLLAMA_URL,
      cipher: {
        available: () => safeStorage.isEncryptionAvailable(),
        encrypt: (plain) => new Uint8Array(safeStorage.encryptString(plain)),
        decrypt: (data) => safeStorage.decryptString(Buffer.from(data))
      }
    })
    const s = services
    preview = new PreviewManager(s.bus, join(__dirname, '../preload/preview.js'), join(app.getPath('userData'), 'screenshots'), (id) => {
      try {
        return s.projects.get(id).path
      } catch {
        return null
      }
    })
    s.setPreview(preview)
    s.projects.onStaticChange = (projectId) => preview?.reloadProject(projectId)
    s.bus.on((event) => {
      for (const w of windows) if (!w.isDestroyed()) w.webContents.send('kaiide:event', event)
    })
    registerIpc({ services: s, preview, isTrustedSender, openProjectWindow: (id) => void createWindow(id) })

    // Hooks for end-to-end tests only (Playwright evaluates in the main process).
    if (process.env.KAIIDE_E2E === '1') {
      ;(globalThis as Record<string, unknown>).__kaiideTest = {
        previewUrl: () => {
          const w = [...windows][0]
          return w ? preview!.currentUrl(w.webContents.id) : null
        },
        selectElement: (selector: string) => {
          const w = [...windows][0]
          return w ? preview!.selectBySelector(w.webContents.id, selector) : false
        },
        approveAll: () => {
          for (const r of s.permissions.pendingRequests()) s.permissions.respond(r.id, true, false)
        }
      }
    }

    createWindow()
    void s.ai.status()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  let quitting = false
  app.on('before-quit', (e) => {
    if (quitting || !services) return
    quitting = true
    e.preventDefault()
    void services
      .dispose()
      .catch((err) => console.error('[app] shutdown failed', err))
      .finally(() => app.quit())
  })
}
