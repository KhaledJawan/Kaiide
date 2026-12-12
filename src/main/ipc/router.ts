import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { promises as fsp } from 'node:fs'
import { basename, extname } from 'node:path'
import { IPC_INVOKE, ipcSchemas, type IpcChannel, type IpcOutputs } from '@shared/ipc'
import type { Attachment, Conversation } from '@shared/types'
import type { Services } from '../services'
import type { PreviewManager } from '../modules/preview/preview'
import { newId } from '../lib/ids'
import { UserError, errorMessage } from '../lib/errors'
import { hardwareSnapshot } from '../modules/hardware/hardware'
import { detectToolchains } from '../modules/runtime/runtime'
import { MODEL_REGISTRY, suggestModels } from '../modules/ai/registry'

type Handler<C extends IpcChannel> = (input: any, event: IpcMainInvokeEvent) => Promise<IpcOutputs[C]> | IpcOutputs[C]

export interface RouterDeps {
  services: Services
  preview: PreviewManager
  isTrustedSender: (event: IpcMainInvokeEvent) => boolean
  openProjectWindow: (projectId: string) => void
}

/**
 * Validated IPC. One invoke channel; every call names a contract channel, comes from a KAIIDE
 * window, and has its payload parsed by the channel's zod schema before any handler runs.
 */
export function registerIpc(deps: RouterDeps): void {
  const { services: s, preview } = deps
  const conv = (c: Conversation): Conversation => c

  const handlers: { [C in IpcChannel]: Handler<C> } = {
    'app:info': () => ({
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron ?? '',
      node: process.versions.node,
      userDataPath: app.getPath('userData')
    }),
    'app:openExternal': async ({ url }) => {
      if (!/^https:\/\//.test(url)) throw new UserError('Only https links can be opened')
      await shell.openExternal(url)
    },
    'app:showInFolder': ({ projectId }) => {
      shell.showItemInFolder(s.projects.get(projectId).path)
    },
    'app:pickDirectory': async ({ title }, e) => {
      const win = BrowserWindow.fromWebContents(e.sender)
      const r = await dialog.showOpenDialog(win!, { title: title ?? 'Choose a folder', properties: ['openDirectory', 'createDirectory'] })
      return r.canceled ? null : (r.filePaths[0] ?? null)
    },
    'app:pickFiles': async (_i, e) => {
      const win = BrowserWindow.fromWebContents(e.sender)
      const r = await dialog.showOpenDialog(win!, { title: 'Attach files', properties: ['openFile', 'multiSelections'] })
      if (r.canceled) return []
      const out: Attachment[] = []
      for (const p of r.filePaths.slice(0, 10)) {
        const stat = await fsp.stat(p)
        const ext = extname(p).toLowerCase()
        const isImage = ['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(ext)
        if (stat.size > (isImage ? 8 : 1) * 1024 * 1024) throw new UserError(`${basename(p)} is too large to attach`)
        const buf = await fsp.readFile(p)
        if (isImage) out.push({ name: basename(p), mime: `image/${ext.slice(1).replace('jpg', 'jpeg')}`, data: buf.toString('base64'), kind: 'image' })
        else if (!buf.includes(0)) out.push({ name: basename(p), mime: 'text/plain', data: buf.toString('utf8'), kind: 'text' })
        else throw new UserError(`${basename(p)} is a binary file. Attach images or text files.`)
      }
      return out
    },
    'app:openProjectWindow': ({ projectId }) => deps.openProjectWindow(projectId),

    'settings:get': () => s.settings.get(),
    'settings:update': (patch) => s.settings.update(patch),
    'settings:setApiKey': ({ providerId, apiKey }) => s.settings.setApiKey(providerId, apiKey),

    'projects:list': () => s.projects.list(),
    'projects:create': (i) => s.projects.create(i),
    'projects:import': ({ path }) => s.projects.import(path),
    'projects:clone': ({ url, parentDir }) => s.projects.clone(url, parentDir),
    'projects:update': ({ id, patch }) => s.projects.update(id, patch),
    'projects:remove': ({ id }) => s.projects.remove(id),
    'projects:open': async ({ id }, e) => {
      const p = await s.projects.open(id)
      preview.attach(e.sender.id, id)
      return p
    },
    'projects:recommend': ({ description, model }) => s.projects.recommend(description, model, s.settings.get().defaultModel),

    'analysis:get': ({ projectId }) => s.projects.cachedAnalysis(projectId),
    'analysis:rescan': ({ projectId }) => s.projects.refreshAnalysis(projectId),

    'conversations:list': ({ projectId }) => s.repos.conversations.list(projectId),
    'conversations:create': ({ projectId, title }) => {
      s.projects.get(projectId)
      const c: Conversation = { id: newId(), projectId, title: title ?? 'New conversation', createdAt: Date.now(), updatedAt: Date.now() }
      s.repos.conversations.insert(c)
      return conv(c)
    },
    'conversations:rename': ({ id, title }) => {
      s.repos.conversations.rename(id, title)
      const c = s.repos.conversations.get(id)
      if (!c) throw new UserError('Conversation not found')
      return c
    },
    'conversations:delete': ({ id }) => {
      s.agent.cancel(id)
      s.repos.conversations.remove(id)
    },
    'conversations:messages': ({ conversationId }) => s.repos.conversations.messages(conversationId),

    'agent:send': (i) => s.agent.send(i),
    'agent:retry': ({ conversationId, model }) => s.agent.retry(conversationId, model),
    'agent:cancel': ({ conversationId }) => s.agent.cancel(conversationId),
    'agent:approve': ({ approvalId, decision, rememberForSession }) => s.permissions.respond(approvalId, decision === 'approve', rememberForSession),
    'agent:pendingApprovals': () => s.permissions.pendingRequests(),

    'ai:status': () => s.ai.status(),
    'ai:testConnection': ({ providerId }) => s.ai.testConnection(providerId),
    'ai:models': ({ providerId }) => s.ai.models(providerId),
    'ai:allModels': () => s.ai.allModels(),
    'ai:pull': ({ model }) => s.ai.pull(model),
    'ai:cancelPull': ({ model }) => s.ai.cancelPull(model),
    'ai:delete': ({ model }) => s.ai.remove(model),
    'ai:suggestions': async () => {
      const hw = await hardwareSnapshot(app.getPath('userData'))
      return hw.gpu?.memoryTotal ? suggestModels(hw.gpu.memoryTotal, 'vram') : suggestModels(hw.memoryTotal, 'ram')
    },
    'ai:registry': () => MODEL_REGISTRY,

    'runtime:list': ({ projectId }) => s.runtime.list(projectId),
    'runtime:start': async ({ projectId }) => s.projects.startServer(projectId),
    'runtime:install': ({ projectId }) => s.projects.install(projectId),
    'runtime:stop': ({ processId }) => s.runtime.stop(processId),
    'runtime:restart': async ({ projectId }) => {
      await s.runtime.stopProject(projectId)
      return s.projects.startServer(projectId)
    },
    'runtime:logs': ({ processId, limit }) => s.runtime.logs(processId, limit),
    'runtime:toolchains': () => detectToolchains(),

    'preview:setBounds': ({ bounds, viewport }, e) => preview.setBounds(e.sender.id, bounds, viewport),
    'preview:navigate': ({ url }, e) => preview.navigate(e.sender.id, url),
    'preview:back': (_i, e) => preview.back(e.sender.id),
    'preview:forward': (_i, e) => preview.forward(e.sender.id),
    'preview:reload': (_i, e) => preview.reload(e.sender.id),
    'preview:state': (_i, e) => preview.state(e.sender.id),
    'preview:screenshot': (_i, e) => preview.screenshot(e.sender.id),
    'preview:inspect': ({ enabled }, e) => preview.inspectMode(e.sender.id, enabled),
    'preview:devtools': (_i, e) => preview.devtools(e.sender.id),
    'preview:console': (_i, e) => preview.consoleEntries(e.sender.id),
    'preview:attach': ({ projectId }, e) => preview.attach(e.sender.id, projectId),

    'git:info': ({ projectId }) => s.git.info(s.projects.get(projectId).path),
    'git:init': async ({ projectId }) => {
      const p = s.projects.get(projectId)
      await s.git.init(p.path)
      const cp = await s.git.createCheckpoint(projectId, p.path, 'Version history turned on', 'user')
      s.repos.checkpoints.insert(cp)
      s.bus.emit({ type: 'checkpoints:updated', projectId })
      return s.git.info(p.path)
    },
    'git:checkpoints': ({ projectId }) => s.repos.checkpoints.list(projectId),
    'git:createCheckpoint': async ({ projectId, message }) => {
      const p = s.projects.get(projectId)
      const cp = await s.git.createCheckpoint(projectId, p.path, message, 'user')
      s.repos.checkpoints.insert(cp)
      s.bus.emit({ type: 'checkpoints:updated', projectId })
      return cp
    },
    'git:restore': async ({ projectId, checkpointId }) => {
      const p = s.projects.get(projectId)
      const target = s.repos.checkpoints.get(checkpointId)
      if (!target || target.projectId !== projectId) throw new UserError('Checkpoint not found')
      const { safety } = await s.git.restore(projectId, p.path, target)
      s.repos.checkpoints.insert(safety)
      s.bus.emit({ type: 'checkpoints:updated', projectId })
      await s.projects.afterAgentChanges(projectId)
      return safety
    },
    'git:changes': async ({ projectId, checkpointId }) => {
      const p = s.projects.get(projectId)
      const cp = s.repos.checkpoints.get(checkpointId)
      if (!cp) throw new UserError('Checkpoint not found')
      return s.git.changesSince(p.path, cp.commit)
    },

    'hardware:snapshot': () => hardwareSnapshot(app.getPath('userData'))
  }

  ipcMain.handle(IPC_INVOKE, async (event, channel: unknown, payload: unknown) => {
    if (!deps.isTrustedSender(event)) return { ok: false, error: 'Untrusted sender' }
    if (typeof channel !== 'string' || !(channel in ipcSchemas)) return { ok: false, error: 'Unknown channel' }
    const ch = channel as IpcChannel
    const parsed = ipcSchemas[ch].safeParse(payload)
    if (!parsed.success) return { ok: false, error: `Invalid request: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}` }
    try {
      const data = await (handlers[ch] as Handler<typeof ch>)(parsed.data, event)
      return { ok: true, data }
    } catch (err) {
      if (!(err instanceof UserError)) console.error(`[ipc] ${ch} failed`, err)
      return { ok: false, error: errorMessage(err) }
    }
  })
}
