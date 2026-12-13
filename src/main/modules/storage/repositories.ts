import type { Database } from './db'
import type {
  ChatMessage,
  Checkpoint,
  Conversation,
  Project,
  ProjectAnalysis,
  ProjectType
} from '@shared/types'

function parse<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string') return fallback
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

interface ProjectRow {
  id: string
  name: string
  path: string
  type: string
  description: string
  category: string
  favorite: number
  archived: number
  stack: string
  created_at: number
  updated_at: number
  last_opened_at: number | null
}

const toProject = (r: ProjectRow): Project => ({
  id: r.id,
  name: r.name,
  path: r.path,
  type: r.type as ProjectType,
  description: r.description,
  category: r.category,
  favorite: r.favorite === 1,
  archived: r.archived === 1,
  stack: parse<string[]>(r.stack, []),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  lastOpenedAt: r.last_opened_at
})

export class ProjectRepo {
  constructor(private readonly db: Database) {}

  list(): Project[] {
    return this.db
      .all<ProjectRow>('SELECT * FROM projects ORDER BY COALESCE(last_opened_at, updated_at) DESC')
      .map(toProject)
  }

  get(id: string): Project | undefined {
    const row = this.db.get<ProjectRow>('SELECT * FROM projects WHERE id = ?', id)
    return row ? toProject(row) : undefined
  }

  byPath(path: string): Project | undefined {
    const row = this.db.get<ProjectRow>('SELECT * FROM projects WHERE path = ?', path)
    return row ? toProject(row) : undefined
  }

  insert(p: Project): void {
    this.db.run(
      `INSERT INTO projects (id,name,path,type,description,category,favorite,archived,stack,created_at,updated_at,last_opened_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      p.id,
      p.name,
      p.path,
      p.type,
      p.description,
      p.category,
      p.favorite ? 1 : 0,
      p.archived ? 1 : 0,
      JSON.stringify(p.stack),
      p.createdAt,
      p.updatedAt,
      p.lastOpenedAt
    )
  }

  save(p: Project): void {
    this.db.run(
      `UPDATE projects SET name=?, type=?, description=?, category=?, favorite=?, archived=?, stack=?, updated_at=?, last_opened_at=? WHERE id=?`,
      p.name,
      p.type,
      p.description,
      p.category,
      p.favorite ? 1 : 0,
      p.archived ? 1 : 0,
      JSON.stringify(p.stack),
      p.updatedAt,
      p.lastOpenedAt,
      p.id
    )
  }

  remove(id: string): void {
    this.db.run('DELETE FROM projects WHERE id = ?', id)
  }
}

interface ConversationRow {
  id: string
  project_id: string
  title: string
  created_at: number
  updated_at: number
}
const toConversation = (r: ConversationRow): Conversation => ({
  id: r.id,
  projectId: r.project_id,
  title: r.title,
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

interface MessageRow {
  id: string
  conversation_id: string
  role: string
  content: string
  mode: string
  model: string | null
  context: string
  attachments: string
  activities: string
  changes: string | null
  status: string
  error: string | null
  stats: string | null
  created_at: number
}
const toMessage = (r: MessageRow): ChatMessage => ({
  id: r.id,
  conversationId: r.conversation_id,
  role: r.role as ChatMessage['role'],
  content: r.content,
  mode: r.mode as ChatMessage['mode'],
  model: r.model,
  context: parse(r.context, []),
  attachments: parse(r.attachments, []),
  activities: parse(r.activities, []),
  changes: parse(r.changes, null),
  status: r.status as ChatMessage['status'],
  error: r.error,
  stats: parse(r.stats, null),
  createdAt: r.created_at
})

export class ConversationRepo {
  constructor(private readonly db: Database) {}

  list(projectId: string): Conversation[] {
    return this.db
      .all<ConversationRow>('SELECT * FROM conversations WHERE project_id = ? ORDER BY updated_at DESC', projectId)
      .map(toConversation)
  }

  get(id: string): Conversation | undefined {
    const r = this.db.get<ConversationRow>('SELECT * FROM conversations WHERE id = ?', id)
    return r ? toConversation(r) : undefined
  }

  insert(c: Conversation): void {
    this.db.run(
      'INSERT INTO conversations (id, project_id, title, created_at, updated_at) VALUES (?,?,?,?,?)',
      c.id,
      c.projectId,
      c.title,
      c.createdAt,
      c.updatedAt
    )
  }

  rename(id: string, title: string): void {
    this.db.run('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?', title, Date.now(), id)
  }

  touch(id: string): void {
    this.db.run('UPDATE conversations SET updated_at = ? WHERE id = ?', Date.now(), id)
  }

  remove(id: string): void {
    this.db.run('DELETE FROM conversations WHERE id = ?', id)
  }

  messages(conversationId: string): ChatMessage[] {
    return this.db
      .all<MessageRow>('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC', conversationId)
      .map(toMessage)
  }

  getMessage(id: string): ChatMessage | undefined {
    const r = this.db.get<MessageRow>('SELECT * FROM messages WHERE id = ?', id)
    return r ? toMessage(r) : undefined
  }

  upsertMessage(m: ChatMessage): void {
    this.db.run(
      `INSERT INTO messages (id,conversation_id,role,content,mode,model,context,attachments,activities,changes,status,error,stats,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET content=excluded.content, activities=excluded.activities, changes=excluded.changes,
         status=excluded.status, error=excluded.error, stats=excluded.stats, model=excluded.model`,
      m.id,
      m.conversationId,
      m.role,
      m.content,
      m.mode,
      m.model,
      JSON.stringify(m.context),
      JSON.stringify(m.attachments),
      JSON.stringify(m.activities),
      m.changes ? JSON.stringify(m.changes) : null,
      m.status,
      m.error,
      m.stats ? JSON.stringify(m.stats) : null,
      m.createdAt
    )
  }

  deleteMessage(id: string): void {
    this.db.run('DELETE FROM messages WHERE id = ?', id)
  }

  /** Mark messages left streaming by a crash or forced quit. */
  recoverInterrupted(): void {
    this.db.run(
      `UPDATE messages SET status = 'cancelled', error = COALESCE(error, 'Interrupted: KAIIDE closed while this response was running.') WHERE status = 'streaming'`
    )
  }
}

interface CheckpointRow {
  id: string
  project_id: string
  ref: string
  commit_sha: string
  message: string
  source: string
  created_at: number
}

export class CheckpointRepo {
  constructor(private readonly db: Database) {}

  list(projectId: string): Checkpoint[] {
    return this.db
      .all<CheckpointRow>('SELECT * FROM checkpoints WHERE project_id = ? ORDER BY created_at DESC, rowid DESC', projectId)
      .map((r) => ({
        id: r.id,
        projectId: r.project_id,
        ref: r.ref,
        commit: r.commit_sha,
        message: r.message,
        source: r.source as Checkpoint['source'],
        createdAt: r.created_at
      }))
  }

  get(id: string): Checkpoint | undefined {
    const r = this.db.get<CheckpointRow>('SELECT * FROM checkpoints WHERE id = ?', id)
    return r
      ? {
          id: r.id,
          projectId: r.project_id,
          ref: r.ref,
          commit: r.commit_sha,
          message: r.message,
          source: r.source as Checkpoint['source'],
          createdAt: r.created_at
        }
      : undefined
  }

  insert(c: Checkpoint): void {
    this.db.run(
      'INSERT INTO checkpoints (id, project_id, ref, commit_sha, message, source, created_at) VALUES (?,?,?,?,?,?,?)',
      c.id,
      c.projectId,
      c.ref,
      c.commit,
      c.message,
      c.source,
      c.createdAt
    )
  }
}

export class AnalysisRepo {
  constructor(private readonly db: Database) {}

  get(projectId: string): ProjectAnalysis | null {
    const r = this.db.get<{ data: string }>('SELECT data FROM analyses WHERE project_id = ?', projectId)
    return r ? parse<ProjectAnalysis | null>(r.data, null) : null
  }

  save(a: ProjectAnalysis): void {
    this.db.run(
      `INSERT INTO analyses (project_id, data, analyzed_at) VALUES (?,?,?)
       ON CONFLICT(project_id) DO UPDATE SET data = excluded.data, analyzed_at = excluded.analyzed_at`,
      a.projectId,
      JSON.stringify(a),
      a.analyzedAt
    )
  }
}

export class KeyValueRepo {
  constructor(private readonly db: Database) {}

  get<T>(key: string): T | undefined {
    const r = this.db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)
    return r ? parse<T | undefined>(r.value, undefined) : undefined
  }

  set(key: string, value: unknown): void {
    this.db.run(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key,
      JSON.stringify(value)
    )
  }

  getSecret(key: string): Uint8Array | undefined {
    const r = this.db.get<{ value: Uint8Array }>('SELECT value FROM secrets WHERE key = ?', key)
    return r?.value
  }

  setSecret(key: string, value: Uint8Array): void {
    this.db.run(
      'INSERT INTO secrets (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key,
      value
    )
  }

  deleteSecret(key: string): void {
    this.db.run('DELETE FROM secrets WHERE key = ?', key)
  }
}

export class ToolLogRepo {
  constructor(private readonly db: Database) {}

  record(entry: {
    id: string
    projectId: string | null
    conversationId: string | null
    tool: string
    permission: string
    status: string
    input: unknown
    output: string | null
    startedAt: number
    finishedAt: number | null
  }): void {
    this.db.run(
      `INSERT INTO tool_log (id, project_id, conversation_id, tool, permission, status, input, output, started_at, finished_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET status = excluded.status, output = excluded.output, finished_at = excluded.finished_at`,
      entry.id,
      entry.projectId,
      entry.conversationId,
      entry.tool,
      entry.permission,
      entry.status,
      JSON.stringify(entry.input ?? null),
      entry.output ? entry.output.slice(0, 20000) : null,
      entry.startedAt,
      entry.finishedAt
    )
  }
}

export interface Repositories {
  projects: ProjectRepo
  conversations: ConversationRepo
  checkpoints: CheckpointRepo
  analyses: AnalysisRepo
  kv: KeyValueRepo
  toolLog: ToolLogRepo
}

export function createRepositories(db: Database): Repositories {
  return {
    projects: new ProjectRepo(db),
    conversations: new ConversationRepo(db),
    checkpoints: new CheckpointRepo(db),
    analyses: new AnalysisRepo(db),
    kv: new KeyValueRepo(db),
    toolLog: new ToolLogRepo(db)
  }
}
