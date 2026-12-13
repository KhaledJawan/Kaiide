import { createServer, type Server } from 'node:http'
import { createReadStream, promises as fsp } from 'node:fs'
import { extname } from 'node:path'
import type { AddressInfo } from 'node:net'
import { SafeFs } from '../fs/safe-fs'
import { isSensitivePath } from '../security/secrets'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.webmanifest': 'application/manifest+json'
}

/**
 * Minimal static file server for plain HTML/CSS/JS projects. Binds to 127.0.0.1 only,
 * serves files inside the site root through SafeFs (no traversal, no symlink escape) and
 * never serves credential files.
 */
export class StaticServer {
  private server: Server | null = null
  readonly fs: SafeFs

  constructor(siteRoot: string) {
    this.fs = new SafeFs(siteRoot)
  }

  async start(port = 0): Promise<number> {
    this.server = createServer((req, res) => {
      void this.handle(req.url ?? '/', req.method ?? 'GET', res)
    })
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject)
      this.server!.listen(port, '127.0.0.1', () => resolve())
    })
    return (this.server!.address() as AddressInfo).port
  }

  private async handle(rawUrl: string, method: string, res: import('node:http').ServerResponse): Promise<void> {
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405).end()
      return
    }
    let pathname: string
    try {
      pathname = decodeURIComponent(new URL(rawUrl, 'http://localhost').pathname)
    } catch {
      res.writeHead(400).end('Bad request')
      return
    }
    const rel = pathname.replace(/^\/+/, '')
    const candidates = rel === '' || rel.endsWith('/') ? [`${rel}index.html`] : [rel, `${rel}.html`, `${rel}/index.html`]
    for (const c of candidates) {
      try {
        if (isSensitivePath(c) || c.split('/').some((seg) => seg.startsWith('.') && seg !== '.well-known')) continue
        const abs = this.fs.resolve(c)
        const stat = await fsp.stat(abs)
        if (!stat.isFile()) continue
        res.writeHead(200, {
          'content-type': MIME[extname(abs).toLowerCase()] ?? 'application/octet-stream',
          'content-length': stat.size,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff'
        })
        if (method === 'HEAD') {
          res.end()
          return
        }
        createReadStream(abs).pipe(res)
        return
      } catch {
        /* try next */
      }
    }
    res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' })
    res.end(`<!doctype html><title>Not found</title><p style="font-family:system-ui;padding:24px">KAIIDE preview: <code>${pathname.replace(/[<>&"]/g, '')}</code> was not found in this project.</p>`)
  }

  async stop(): Promise<void> {
    const s = this.server
    this.server = null
    if (s) await new Promise<void>((resolve) => s.close(() => resolve()))
  }
}
