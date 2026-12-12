import { useCallback, useEffect, useRef, useState } from 'react'
import { WorkspaceHeader } from '../components/Header'
import { ErrorBoundary } from '../components/ui'
import { AssistantPanel } from '../features/assistant/AssistantPanel'
import { VisualWorkspace } from '../features/workspace/VisualWorkspace'

const KEY = 'kaiide.split'

export function WorkspaceScreen() {
  const [left, setLeft] = useState(() => {
    const v = Number(localStorage.getItem(KEY))
    return v >= 22 && v <= 65 ? v : 35
  })
  const [drag, setDrag] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const onMove = useCallback((e: MouseEvent) => {
    const rect = box.current?.getBoundingClientRect()
    if (!rect) return
    const rtl = document.documentElement.dir === 'rtl'
    const x = rtl ? rect.right - e.clientX : e.clientX - rect.left
    const pct = Math.min(65, Math.max(22, (x / rect.width) * 100))
    setLeft(pct)
  }, [])
  useEffect(() => {
    if (!drag) return
    const up = (): void => setDrag(false)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', up)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', up)
    }
  }, [drag, onMove])
  useEffect(() => {
    localStorage.setItem(KEY, String(Math.round(left)))
  }, [left])

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <WorkspaceHeader />
      <div ref={box} style={{ flex: 1, display: 'flex', minHeight: 0, userSelect: drag ? 'none' : undefined }}>
        <section aria-label="AI Assistant" style={{ width: `${left}%`, minWidth: 320, display: 'flex', flexDirection: 'column', background: 'var(--s1)' }}>
          <ErrorBoundary label="Assistant">
            <AssistantPanel />
          </ErrorBoundary>
        </section>
        <div
          className={`splitter ${drag ? 'drag' : ''}`}
          role="separator"
          aria-orientation="vertical"
          aria-valuenow={Math.round(left)}
          tabIndex={0}
          onMouseDown={() => setDrag(true)}
          onDoubleClick={() => setLeft(35)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') setLeft((v) => Math.max(22, v - 2))
            if (e.key === 'ArrowRight') setLeft((v) => Math.min(65, v + 2))
          }}
        />
        <section aria-label="Visual Workspace" style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', pointerEvents: drag ? 'none' : undefined }}>
          <ErrorBoundary label="Workspace">
            <VisualWorkspace dragging={drag} />
          </ErrorBoundary>
        </section>
      </div>
    </div>
  )
}
