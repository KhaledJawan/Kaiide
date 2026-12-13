import { useEffect, useState } from 'react'
import { useApp } from './store/app'
import { ErrorBoundary, Logo, Toasts } from './components/ui'
import { ProjectsScreen } from './screens/Projects'
import { WorkspaceScreen } from './screens/Workspace'
import { SettingsScreen } from './screens/Settings'

function useTheme(): void {
  const theme = useApp((s) => s.settings?.theme ?? 'system')
  const language = useApp((s) => s.settings?.language ?? 'en')
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const on = (): void => setSystemDark(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  const dark = theme === 'dark' || (theme === 'system' && systemDark)
  useEffect(() => {
    document.documentElement.className = dark ? 'dark' : 'light'
    document.documentElement.lang = language
    document.documentElement.dir = language === 'fa' ? 'rtl' : 'ltr'
  }, [dark, language])
}

export function App() {
  const ready = useApp((s) => s.ready)
  const screen = useApp((s) => s.screen)
  const init = useApp((s) => s.init)
  const [error, setError] = useState<string | null>(null)
  useTheme()
  useEffect(() => {
    init().catch((err: Error) => setError(err.message))
  }, [init])

  if (!ready) {
    return (
      <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
        <Logo />
        <b style={{ letterSpacing: '0.08em' }}>KAIIDE</b>
        {error ? <span className="t-error">Could not start: {error}</span> : <span className="fa">Starting…</span>}
      </div>
    )
  }
  return (
    <ErrorBoundary label="KAIIDE">
      {screen === 'projects' && <ProjectsScreen />}
      {screen === 'workspace' && <WorkspaceScreen />}
      {screen === 'settings' && <SettingsScreen />}
      <Toasts />
    </ErrorBoundary>
  )
}
