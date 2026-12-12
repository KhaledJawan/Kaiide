import type { IpcChannel, IpcInput, IpcOutputs, AppEvent } from '@shared/ipc'

/** Typed access to the preload bridge. */
export function invoke<C extends IpcChannel>(channel: C, payload?: IpcInput<C>): Promise<IpcOutputs[C]> {
  return window.kaiide.invoke(channel, payload)
}

export function onEvent(listener: (e: AppEvent) => void): () => void {
  return window.kaiide.onEvent(listener)
}
