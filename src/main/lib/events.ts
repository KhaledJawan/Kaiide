import type { AppEvent } from '@shared/ipc'

type Listener = (event: AppEvent) => void

/** In-process bus. The IPC layer forwards every event to renderer windows. */
export class EventBus {
  private listeners = new Set<Listener>()

  on(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  emit(event: AppEvent): void {
    for (const l of this.listeners) {
      try {
        l(event)
      } catch (err) {
        console.error('[events] listener failed', err)
      }
    }
  }
}
