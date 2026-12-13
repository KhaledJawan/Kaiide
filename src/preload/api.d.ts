import type { AppEvent, IpcChannel, IpcInput, IpcOutputs } from '../shared/ipc'

declare global {
  interface Window {
    kaiide: {
      invoke<C extends IpcChannel>(channel: C, payload?: IpcInput<C>): Promise<IpcOutputs[C]>
      onEvent(listener: (event: AppEvent) => void): () => void
      platform: string
    }
  }
}

export {}
