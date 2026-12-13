import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const ROOT = resolve(__dirname, '../..')

export async function launch(userData: string, ollamaUrl: string): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: [join(ROOT, 'out/main/index.js'), '--no-sandbox'],
    cwd: ROOT,
    env: { ...process.env, KAIIDE_USER_DATA: userData, KAIIDE_OLLAMA_URL: ollamaUrl, KAIIDE_E2E: '1', NODE_OPTIONS: '' }
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  // Make the window fill the virtual screen so screenshots are deterministic.
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!
    w.setBounds({ x: 0, y: 0, width: 1440, height: 900 })
  })
  return { app, page }
}

/**
 * Screenshot of the real screen (X display), so the native preview view is included.
 * Falls back to the renderer-only screenshot when no X display tool is available.
 */
export async function screenshot(page: Page, name: string): Promise<void> {
  const dir = join(ROOT, 'docs/screenshots')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${name}.png`)
  await page.waitForTimeout(400)
  try {
    if (!process.env.DISPLAY) throw new Error('no display')
    execFileSync('import', ['-window', 'root', '-crop', '1440x900+0+0', file], { stdio: 'ignore' })
  } catch {
    await page.screenshot({ path: file })
  }
}
