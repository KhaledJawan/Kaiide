import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

// SQLite storage built on Node's bundled `node:sqlite` (available in Electron's Node runtime),
// so KAIIDE needs no native module rebuild per platform.

const MIGRATIONS: string[] = [
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS projects (
     id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, type TEXT NOT NULL,
     description TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '',
     favorite INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
     stack TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
     last_opened_at INTEGER);
   CREATE TABLE IF NOT EXISTS conversations (
     id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     title TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS idx_conv_project ON conversations(project_id, updated_at);
   CREATE TABLE IF NOT EXISTS messages (
     id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
     role TEXT NOT NULL, content TEXT NOT NULL, mode TEXT NOT NULL, model TEXT,
     context TEXT NOT NULL DEFAULT '[]', attachments TEXT NOT NULL DEFAULT '[]',
     activities TEXT NOT NULL DEFAULT '[]', changes TEXT, status TEXT NOT NULL, error TEXT,
     stats TEXT, created_at INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS idx_msg_conv ON messages(conversation_id, created_at);
   CREATE TABLE IF NOT EXISTS checkpoints (
     id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     ref TEXT NOT NULL, commit_sha TEXT NOT NULL, message TEXT NOT NULL, source TEXT NOT NULL,
     created_at INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS idx_cp_project ON checkpoints(project_id, created_at);
   CREATE TABLE IF NOT EXISTS analyses (
     project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, data TEXT NOT NULL,
     analyzed_at INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS tool_log (
     id TEXT PRIMARY KEY, project_id TEXT, conversation_id TEXT, tool TEXT NOT NULL,
     permission TEXT NOT NULL, status TEXT NOT NULL, input TEXT, output TEXT,
     started_at INTEGER NOT NULL, finished_at INTEGER);
   CREATE TABLE IF NOT EXISTS secrets (key TEXT PRIMARY KEY, value BLOB NOT NULL);`
]

export class Database {
  readonly db: DatabaseSync

  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;')
    this.migrate()
  }

  private migrate(): void {
    this.db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)')
    const row = this.db.prepare('SELECT version FROM schema_version').get() as { version: number } | undefined
    let version = row?.version ?? 0
    if (!row) this.db.prepare('INSERT INTO schema_version (version) VALUES (0)').run()
    while (version < MIGRATIONS.length) {
      const sql = MIGRATIONS[version]!
      this.db.exec('BEGIN')
      try {
        this.db.exec(sql)
        version += 1
        this.db.prepare('UPDATE schema_version SET version = ?').run(version)
        this.db.exec('COMMIT')
      } catch (err) {
        this.db.exec('ROLLBACK')
        throw err
      }
    }
  }

  all<T>(sql: string, ...params: (string | number | null | Uint8Array)[]): T[] {
    return this.db.prepare(sql).all(...params) as T[]
  }

  get<T>(sql: string, ...params: (string | number | null | Uint8Array)[]): T | undefined {
    return this.db.prepare(sql).get(...params) as T | undefined
  }

  run(sql: string, ...params: (string | number | null | Uint8Array)[]): void {
    this.db.prepare(sql).run(...params)
  }

  close(): void {
    this.db.close()
  }
}
