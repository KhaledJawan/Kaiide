import { contextBridge, ipcRenderer } from 'electron'

// Preload for the embedded preview (untrusted web content). It exposes exactly two calls used
// by KAIIDE's visual inspector. The main process validates every payload and treats it as page
// data: a page could call these itself, so nothing here grants any capability.
contextBridge.exposeInMainWorld('kaiidePreview', {
  report: (json: string): void => {
    if (typeof json === 'string' && json.length < 200_000) ipcRenderer.send('kaiide:preview-element', json)
  },
  cancel: (): void => ipcRenderer.send('kaiide:preview-cancel')
})
