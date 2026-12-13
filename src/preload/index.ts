import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { AppEvent, IpcChannel, IpcInput, IpcOutputs } from '../shared/ipc'

// The only bridge between the renderer and Node/Electron. It exposes a typed invoke function
// and an event subscription; no Node APIs, no raw ipcRenderer.

const api = {
  invoke: async <C extends IpcChannel>(channel: C, payload?: IpcInput<C>): Promise<IpcOutputs[C]> => {
    const res = (await ipcRenderer.invoke('kaiide:invoke', channel, payload)) as { ok: boolean; data?: IpcOutputs[C]; error?: string }
    if (!res.ok) throw new Error(res.error ?? 'Request failed')
    return res.data as IpcOutputs[C]
  },
  onEvent: (listener: (event: AppEvent) => void): (() => void) => {
    const wrapped = (_e: IpcRendererEvent, ev: AppEvent): void => listener(ev)
    ipcRenderer.on('kaiide:event', wrapped)
    return () => ipcRenderer.removeListener('kaiide:event', wrapped)
  },
  platform: process.platform
}

export type KaiideApi = typeof api

contextBridge.exposeInMainWorld('kaiide', api)
