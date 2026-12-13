/// <reference lib="dom" />
import { test, expect } from '@playwright/test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startFakeOllama, type FakeOllama } from '../fixtures/fake-ollama'
import { launch, screenshot } from './helpers'

// End-to-end run of the MVP acceptance workflow against the real Electron app.
// The only stand-in is the model: a scripted server speaking Ollama's HTTP API, because this
// CI machine has no GPU model. Everything else (agent, approvals, files, Git checkpoints,
// static server, WebContentsView preview, inspector, persistence) is the shipped code.

const SITE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Fade District</title>
  <link rel="stylesheet" href="styles.css">
</head>
<body>
  <header><span class="brand">FADE DISTRICT</span><nav><a href="#services">Services</a><a href="#visit">Visit</a></nav></header>
  <main>
    <h1 id="hero-title">Sharp cuts, no waiting.</h1>
    <p>Walk-ins welcome. Book online in under a minute.</p>
    <button class="book-button">Book now</button>
    <section id="services"><h2>Services</h2><ul><li>Signature cut · €32</li><li>Hot towel shave · €26</li><li>Beard trim · €18</li></ul></section>
  </main>
</body>
</html>`
const CSS = `body{margin:0;font-family:system-ui,sans-serif;color:#111}
header{display:flex;justify-content:space-between;padding:20px 32px;border-bottom:1px solid #eee}
.brand{font-weight:700;letter-spacing:.2em}nav a{margin-left:20px;color:#555;text-decoration:none}
main{padding:48px 32px;max-width:720px}h1{font-size:44px;margin:0 0 12px}
.book-button{background:#111;color:#fff;border:0;border-radius:6px;padding:20px 48px;font-size:20px;cursor:pointer}`

let fake: FakeOllama
let userData: string
let projectsDir: string
const seenContexts: string[] = []

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'kaiide-e2e-data-'))
  projectsDir = mkdtempSync(join(tmpdir(), 'kaiide-e2e-projects-'))
  fake = await startFakeOllama((req) => {
    const userMsgs = req.messages.filter((m) => m.role === 'user')
    const full = userMsgs[userMsgs.length - 1]?.content ?? ''
    const request = full.slice(full.lastIndexOf('# Request'))
    const toolMsgs = req.messages.filter((m) => m.role === 'tool').length
    if (request.includes('barbershop')) {
      if (toolMsgs === 0)
        return {
          content: 'I will create the page and its styles.',
          toolCalls: [
            { name: 'write_file', arguments: { path: 'index.html', content: SITE } },
            { name: 'write_file', arguments: { path: 'styles.css', content: CSS } }
          ]
        }
      if (toolMsgs === 2) return { toolCalls: [{ name: 'start_preview', arguments: {} }] }
      return { content: 'Your website is running in the preview. It has a header, a headline, a booking button and a services list.' }
    }
    if (request.includes('Make this button smaller')) {
      seenContexts.push(full)
      if (toolMsgs === 0) return { content: 'Making the booking button smaller.', toolCalls: [{ name: 'edit_file', arguments: { path: 'styles.css', find: 'padding:20px 48px;font-size:20px', replace: 'padding:10px 22px;font-size:15px' } }] }
      return { content: 'Done. The button is now smaller.' }
    }
    return { content: 'Hello from the local model.' }
  })
})

test.afterAll(async () => {
  await fake?.close()
  rmSync(userData, { recursive: true, force: true })
  rmSync(projectsDir, { recursive: true, force: true })
})

test('MVP workflow: create, build by conversation, preview, select, change, restore, reopen', async () => {
  let { app, page } = await launch(userData, fake.url)

  // 1-3: connected to the local model server and a model is selected automatically.
  await expect(page.getByText('Local AI · ready')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('model-picker')).toContainText('qwen2.5-coder:7b')
  await page.evaluate((dir) => window.kaiide.invoke('settings:update', { projectsDir: dir, theme: 'dark' }), projectsDir)
  await screenshot(page, '01-projects')

  // 4: create a real project.
  await page.getByTestId('empty-project').click()
  await page.getByTestId('project-name').fill('Fade District')
  await page.getByTestId('create-empty').click()
  await expect(page.getByTestId('project-switcher')).toContainText('Fade District')

  // 5-7: ask the AI to build a website, approve its changes, observe the agent.
  await page.getByTestId('composer').fill('Create a one-page website for my barbershop Fade District')
  await page.getByTestId('composer').press('Enter')
  for (let i = 0; i < 3; i++) {
    const approve = page.getByTestId('approve').first()
    await approve.waitFor({ timeout: 20000 })
    if (i === 0) await screenshot(page, '02-approval')
    await approve.click()
  }
  await expect(page.getByText('Your website is running in the preview')).toBeVisible({ timeout: 30000 })
  await expect(page.getByTestId('activity')).toHaveCount(3)
  await expect(page.getByTestId('changes')).toContainText('index.html')
  const projectPath = join(projectsDir, 'fade-district')
  expect(readFileSync(join(projectPath, 'index.html'), 'utf8')).toContain('Book now')

  // 8-9: the generated project runs and the real site shows inside KAIIDE.
  await page.getByTestId('tab-preview').click()
  await expect(page.getByTestId('preview-frame')).toBeVisible({ timeout: 20000 })
  await expect.poll(async () => app.evaluate(() => (globalThis as any).__kaiideTest.previewUrl()), { timeout: 20000 }).toMatch(/^http:\/\/localhost:\d+\/$/)
  await page.waitForTimeout(800)
  await screenshot(page, '03-live-preview')

  // 10: select a visual element.
  await page.getByTestId('inspect-toggle').click()
  await expect.poll(async () => app.evaluate(() => (globalThis as any).__kaiideTest.selectElement('.book-button')), { timeout: 10000 }).toBe(true)
  await expect(page.getByTestId('element-panel')).toContainText('Book now')
  await expect(page.getByTestId('context-tags')).toContainText('button.book-button')
  await screenshot(page, '04-element-selected')

  // 11-12: request a change to that element and see the updated running product.
  await page.getByTestId('composer').fill('Make this button smaller')
  await page.getByTestId('composer').press('Enter')
  await page.getByTestId('approve').first().click({ timeout: 20000 })
  await expect(page.getByText('Done. The button is now smaller.')).toBeVisible({ timeout: 30000 })
  expect(seenContexts[0]).toContain('book-button')
  expect(seenContexts[0]).toMatch(/Likely source \(text match, verify before editing\): .*index\.html/)
  expect(readFileSync(join(projectPath, 'styles.css'), 'utf8')).toContain('padding:10px 22px')
  await page.waitForTimeout(1500)
  await screenshot(page, '05-after-change')

  // 13: restore the checkpoint taken before the change.
  await page.getByTestId('tab-overview').click()
  const cp = page.getByTestId('checkpoint').filter({ hasText: 'Before: Make this button smaller' })
  await cp.getByTestId('restore-checkpoint').click()
  await page.getByTestId('confirm-restore').click()
  await expect.poll(() => readFileSync(join(projectPath, 'styles.css'), 'utf8'), { timeout: 15000 }).toContain('padding:20px 48px')
  await screenshot(page, '06-overview')

  // 14: close and reopen without losing history.
  await app.close()
  ;({ app, page } = await launch(userData, fake.url))
  await page.getByRole('button', { name: 'Open' }).first().click()
  await expect(page.getByText('Your website is running in the preview')).toBeVisible({ timeout: 20000 })
  await expect(page.getByText('Done. The button is now smaller.')).toBeVisible()
  await app.close()
})

test('settings: theme, language with RTL, and permission policy persist', async () => {
  const { app, page } = await launch(userData, fake.url)
  await page.evaluate(() => window.kaiide.invoke('settings:update', { language: 'fa', theme: 'light' }))
  await expect.poll(() => page.evaluate(() => document.documentElement.dir)).toBe('rtl')
  await expect.poll(() => page.evaluate(() => document.documentElement.className)).toBe('light')
  await page.evaluate(() => window.kaiide.invoke('settings:update', { language: 'en', theme: 'dark' }))
  await expect.poll(() => page.evaluate(() => document.documentElement.dir)).toBe('ltr')
  // The renderer cannot smuggle invalid settings past validation.
  const err = await page.evaluate(() => window.kaiide.invoke('settings:update', { permissions: { edit: 'always' } } as never).then(() => null, (e: Error) => e.message))
  expect(err).toMatch(/Invalid request/)
  await app.close()
})

test('cloud AI: providers are listed, off by default, and the model picker separates local from cloud', async () => {
  const { app, page } = await launch(userData, fake.url)
  await page.getByTestId('model-picker').first().click()
  await expect(page.getByText('On this computer', { exact: true })).toBeVisible()
  await expect(page.getByText(/add ChatGPT, Claude or Gemini/)).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByTestId('ai-chip').first().click()
  for (const id of ['openai', 'anthropic', 'gemini']) await expect(page.getByTestId(`cloud-${id}`)).toBeVisible()
  await expect(page.getByTestId('cloud-anthropic').getByText('No key')).toBeVisible()
  await page.getByTestId('cloud-anthropic').scrollIntoViewIfNeeded()
  await screenshot(page, '07-cloud-ai')
  // A cloud model can't be used until its key is saved.
  const err = await page.evaluate(() => window.kaiide.invoke('ai:testConnection', { providerId: 'anthropic' }).then(() => null, (e: Error) => e.message))
  expect(err).toMatch(/turned off/)
  await app.close()
})

test('first run without any AI shows both ways to set it up', async () => {
  const fresh = mkdtempSync(join(tmpdir(), 'kaiide-e2e-noai-'))
  const { app, page } = await launch(fresh, 'http://127.0.0.1:9')
  await expect(page.getByTestId('ai-setup')).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('ai-setup')).toContainText('Local AI')
  await expect(page.getByTestId('ai-setup')).toContainText('Cloud AI')
  await expect(page.getByTestId('ai-chip')).toContainText('Local AI · not running')
  await screenshot(page, '00-first-run')
  await app.close()
  rmSync(fresh, { recursive: true, force: true })
})
