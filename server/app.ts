import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import b4a from 'b4a'
import crypto from 'hypercore-crypto'
import Busboy from 'busboy'
import express, { type Request, type Response, type NextFunction } from 'express'
import { WebSocketServer, WebSocket } from 'ws'
import type { AppSettings, AppStateSnapshot } from '../shared/types.ts'
import { isPathSafe, sanitizeFileName, toRelativePath } from '../shared/validation.ts'
import { getLanAddresses } from './p2p/lan-discovery.ts'
import { TransferOrchestrator } from './p2p/orchestrator.ts'
import type { AppStorage } from './storage/store.ts'

export interface WinConServerOptions {
  storage: AppStorage
  port?: number
  host?: string
  allowLanControl?: boolean
  distDir?: string
  bootstrap?: Array<{ host: string; port: number }>
  disableLanDiscovery?: boolean
}

function isLoopbackIp(addr: string | undefined): boolean {
  if (!addr) return false
  return (
    addr === '127.0.0.1' ||
    addr === '::1' ||
    addr === '::ffff:127.0.0.1' ||
    addr.startsWith('127.')
  )
}

function encodeContentDisposition(filename: string): string {
  const safe = sanitizeFileName(filename)
  const encoded = encodeURIComponent(safe).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)
  return `attachment; filename="${safe.replace(/"/g, '_')}"; filename*=UTF-8''${encoded}`
}

async function listDirectorySafe(targetDir?: string): Promise<{
  currentDir: string
  parentDir: string | null
  shortcuts: Array<{ label: string; path: string }>
  entries: Array<{ name: string; path: string; isDir: boolean; size: number }>
}> {
  const home = os.homedir()
  const shortcuts = [
    { label: 'Home', path: home },
    { label: 'Desktop', path: path.join(home, 'Desktop') },
    { label: 'Downloads', path: path.join(home, 'Downloads') },
    { label: 'Documents', path: path.join(home, 'Documents') }
  ].filter((s) => fs.existsSync(s.path))

  const dir = targetDir && isPathSafe(targetDir) ? path.resolve(targetDir) : home
  const dirents = await fs.promises.readdir(dir, { withFileTypes: true })
  const entries: Array<{ name: string; path: string; isDir: boolean; size: number }> = []

  for (const d of dirents) {
    if (d.name.startsWith('.') && process.platform !== 'win32') continue
    const full = path.join(dir, d.name)
    try {
      if (d.isDirectory()) {
        entries.push({ name: d.name, path: full, isDir: true, size: 0 })
      } else if (d.isFile()) {
        const st = await fs.promises.stat(full)
        entries.push({ name: d.name, path: full, isDir: false, size: st.size })
      }
    } catch {
      // Skip inaccessible system files
    }
  }

  entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
    return a.name.localeCompare(b.name)
  })

  const parsed = path.parse(dir)
  const parentDir = parsed.root === dir ? null : path.dirname(dir)

  return { currentDir: dir, parentDir, shortcuts, entries }
}

export async function createWinConServer(opts: WinConServerOptions): Promise<{
  app: express.Express
  server: http.Server
  orchestrator: TransferOrchestrator
  port: number
  lanUrls: string[]
  close: () => Promise<void>
}> {
  const app = express()
  const server = http.createServer(app)
  const allowLanControl = opts.allowLanControl ?? process.env.WINCON_ALLOW_LAN_CONTROL === '1'
  const clients = new Set<WebSocket>()
  let latestSnapshot: AppStateSnapshot | null = null

  const wss = new WebSocketServer({ server, path: '/ws' })
  wss.on('error', () => {
    // Server listen/socket errors are handled on `server`
  })

  wss.on('connection', (ws, req) => {
    if (!allowLanControl && !isLoopbackIp(req.socket.remoteAddress)) {
      ws.close(1008, 'Localhost control only')
      return
    }
    clients.add(ws)
    if (latestSnapshot) {
      ws.send(JSON.stringify({ type: 'state', data: latestSnapshot }))
    }
    ws.on('close', () => clients.delete(ws))
    ws.on('error', () => clients.delete(ws))
  })

  const broadcastSnapshot = (snap: AppStateSnapshot) => {
    latestSnapshot = snap
    const payload = JSON.stringify({ type: 'state', data: snap })
    for (const ws of clients) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload)
      }
    }
  }

  const requestedPort = opts.port ?? 4321
  const orchestrator = new TransferOrchestrator({
    storage: opts.storage,
    port: requestedPort,
    lanUrls: [],
    onSnapshot: broadcastSnapshot,
    bootstrap: opts.bootstrap,
    disableLanDiscovery: opts.disableLanDiscovery
  })

  const requireLocalControl = (req: Request, res: Response, next: NextFunction) => {
    if (allowLanControl || isLoopbackIp(req.socket.remoteAddress)) {
      next()
      return
    }
    res.status(403).json({
      error: 'Host control APIs are restricted to localhost. Use /share/:token for guest downloads.'
    })
  }

  // Raw JSON parser for control endpoints
  app.use('/api', (req, res, next) => {
    if (req.path === '/send/upload') {
      next()
      return
    }
    express.json({ limit: '2mb' })(req, res, next)
  })

  // ---------- GUEST LAN SHARE ENDPOINTS (open to LAN) ----------

  app.get('/api/share/:token', (req, res) => {
    const info = orchestrator.getWebShareInfo(String(req.params.token))
    if (!info) {
      res.status(404).json({ error: 'Share link expired or not found' })
      return
    }
    res.json(info)
  })

  app.get('/api/share/:token/file/:fileId', (req, res) => {
    const record = orchestrator.getShareFileRecord(
      String(req.params.token),
      String(req.params.fileId)
    )
    if (!record) {
      res.status(404).json({ error: 'File no longer available' })
      return
    }

    const total = record.size
    const range = req.headers.range
    res.setHeader('Content-Disposition', encodeContentDisposition(record.name))
    res.setHeader('Accept-Ranges', 'bytes')

    if (range && total > 0) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range)
      if (!m) {
        res.status(416).end()
        return
      }
      const start = m[1] ? Number.parseInt(m[1], 10) : 0
      const end = m[2] ? Math.min(Number.parseInt(m[2], 10), total - 1) : total - 1
      if (start < 0 || start >= total || end < start) {
        res.status(416).end()
        return
      }
      res.status(206)
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`)
      res.setHeader('Content-Length', String(end - start + 1))
      fs.createReadStream(record.localPath, { start, end }).pipe(res)
      return
    }

    res.setHeader('Content-Length', String(total))
    fs.createReadStream(record.localPath).pipe(res)
  })

  // ---------- HOST CONTROL ENDPOINTS ----------

  app.get('/api/state', requireLocalControl, (_req, res) => {
    res.json(orchestrator.getSnapshot())
  })

  app.post('/api/toast/clear', requireLocalControl, (_req, res) => {
    orchestrator.clearToast()
    res.json({ ok: true })
  })

  app.get('/api/fs/list', requireLocalControl, async (req, res) => {
    try {
      const dir = typeof req.query.dir === 'string' ? req.query.dir : undefined
      const result = await listDirectorySafe(dir)
      res.json(result)
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Cannot read directory' })
    }
  })

  app.post('/api/send/upload', requireLocalControl, (req, res) => {
    const bb = Busboy({ headers: req.headers, limits: { files: 2000 } })
    const relativePaths: string[] = []
    const stagedWrites: Array<Promise<{
      tempPath: string
      name: string
      relativePath: string
      size: number
    }>> = []

    bb.on('field', (name, val) => {
      if (name === 'relativePath') {
        relativePaths.push(val)
      } else if (name === 'relativePaths') {
        try {
          const parsed = JSON.parse(val)
          if (Array.isArray(parsed)) {
            for (const p of parsed) relativePaths.push(String(p))
          }
        } catch {}
      }
    })

    let fileIndex = 0
    bb.on('file', (_fieldname, stream, info) => {
      const idx = fileIndex++
      const originalName = sanitizeFileName(info.filename || `file-${idx}`)
      const tempName = `${b4a.toString(crypto.randomBytes(12), 'hex')}-${originalName}`
      const tempPath = path.join(opts.storage.stagingDir, tempName)
      let bytes = 0

      const p = new Promise<{
        tempPath: string
        name: string
        relativePath: string
        size: number
      }>((resolve, reject) => {
        const out = fs.createWriteStream(tempPath)
        stream.on('data', (chunk: Buffer) => {
          bytes += chunk.length
        })
        stream.on('error', reject)
        out.on('error', reject)
        out.on('finish', () => {
          const rel = toRelativePath(relativePaths[idx] || originalName) || originalName
          resolve({ tempPath, name: originalName, relativePath: rel, size: bytes })
        })
        stream.pipe(out)
      })
      stagedWrites.push(p)
    })

    bb.on('error', (err: Error) => {
      res.status(400).json({ error: err.message })
    })

    bb.on('finish', async () => {
      try {
        const files = await Promise.all(stagedWrites)
        await orchestrator.stageUploadedFiles(files)
        res.json({ ok: true, count: files.length })
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed' })
      }
    })

    req.pipe(bb)
  })

  app.post('/api/send/disk', requireLocalControl, async (req, res) => {
    try {
      const paths = Array.isArray(req.body?.paths) ? req.body.paths.map(String) : []
      if (paths.length === 0) {
        res.status(400).json({ error: 'No paths provided' })
        return
      }
      await orchestrator.stageDiskPaths(paths)
      res.json({ ok: true })
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to stage paths' })
    }
  })

  app.delete('/api/send/file/:fileId', requireLocalControl, (req, res) => {
    orchestrator.removeStagedFile(String(req.params.fileId))
    res.json({ ok: true })
  })

  app.post('/api/send/text', requireLocalControl, (req, res) => {
    try {
      const content = typeof req.body?.content === 'string' ? req.body.content : ''
      orchestrator.addTextSnippet(content)
      res.json({ ok: true })
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add text' })
    }
  })

  app.delete('/api/send/text/:textId', requireLocalControl, (req, res) => {
    orchestrator.removeTextSnippet(String(req.params.textId))
    res.json({ ok: true })
  })

  app.post('/api/send/start', requireLocalControl, async (_req, res) => {
    try {
      const topicHex = await orchestrator.startSendSession()
      res.json({ ok: true, topicHex })
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to start sharing' })
    }
  })

  app.post('/api/session/end', requireLocalControl, async (_req, res) => {
    await orchestrator.endSession()
    res.json({ ok: true })
  })

  app.post('/api/receive/join', requireLocalControl, async (req, res) => {
    try {
      const code = typeof req.body?.code === 'string' ? req.body.code : ''
      await orchestrator.joinSession(code)
      res.json({ ok: true })
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to join session' })
    }
  })

  app.post('/api/receive/download/:fileId', requireLocalControl, async (req, res) => {
    try {
      await orchestrator.downloadFile(String(req.params.fileId))
      res.json({ ok: true })
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Download failed' })
    }
  })

  app.post('/api/receive/download-all', requireLocalControl, async (_req, res) => {
    try {
      await orchestrator.downloadAll()
      res.json({ ok: true })
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Download all failed' })
    }
  })

  app.post('/api/receive/pause/:fileId', requireLocalControl, (req, res) => {
    orchestrator.pauseDownload(String(req.params.fileId))
    res.json({ ok: true })
  })

  app.post('/api/session/pair-peer', requireLocalControl, (req, res) => {
    const peerKey = typeof req.body?.peerKey === 'string' ? req.body.peerKey : ''
    orchestrator.voteRememberPeer(peerKey)
    res.json({ ok: true })
  })

  // ---------- PAIRING & DEVICES ----------

  app.post('/api/pairing/host', requireLocalControl, async (_req, res) => {
    try {
      const topicHex = await orchestrator.hostPairing()
      res.json({ ok: true, topicHex })
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to host pairing' })
    }
  })

  app.post('/api/pairing/join', requireLocalControl, async (req, res) => {
    try {
      const code = typeof req.body?.code === 'string' ? req.body.code : ''
      await orchestrator.joinPairing(code)
      res.json({ ok: true })
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to join pairing' })
    }
  })

  app.post('/api/pairing/stop', requireLocalControl, async (_req, res) => {
    await orchestrator.stopPairing()
    res.json({ ok: true })
  })

  app.patch('/api/devices/:pubkey', requireLocalControl, async (req, res) => {
    try {
      const name = typeof req.body?.displayName === 'string' ? req.body.displayName : ''
      await orchestrator.renamePairedDevice(String(req.params.pubkey), name)
      res.json({ ok: true })
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Rename failed' })
    }
  })

  app.delete('/api/devices/:pubkey', requireLocalControl, async (req, res) => {
    await orchestrator.removePairedDevice(String(req.params.pubkey))
    res.json({ ok: true })
  })

  app.post('/api/devices/:pubkey/invite', requireLocalControl, async (req, res) => {
    try {
      await orchestrator.invitePairedDevice(String(req.params.pubkey))
      res.json({ ok: true })
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invite failed' })
    }
  })

  app.post('/api/invites/:id/respond', requireLocalControl, async (req, res) => {
    const accept = req.body?.accept === true
    await orchestrator.respondToInvite(String(req.params.id), accept)
    res.json({ ok: true })
  })

  // ---------- SETTINGS & RELAY ----------

  app.patch('/api/settings', requireLocalControl, async (req, res) => {
    try {
      const next = await orchestrator.updateSettings((req.body ?? {}) as Partial<AppSettings>)
      res.json(next)
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Settings update failed' })
    }
  })

  app.post('/api/relay/test', requireLocalControl, async (req, res) => {
    const code = typeof req.body?.code === 'string' ? req.body.code : ''
    const result = await orchestrator.testRelay(code)
    res.json(result)
  })

  // ---------- STATIC FRONTEND ----------
  const distDir = opts.distDir ?? path.resolve(process.cwd(), 'dist')
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir))
    app.use((req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        next()
        return
      }
      const indexFile = path.join(distDir, 'index.html')
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile)
        return
      }
      next()
    })
  }

  const host = opts.host ?? '0.0.0.0'
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(requestedPort, host, () => {
        server.off('error', reject)
        resolve()
      })
    })
  } catch (err) {
    wss.close()
    await orchestrator.destroy().catch(() => {})
    throw err
  }

  const addr = server.address()
  const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort
  const lanIps = getLanAddresses()
  const lanUrls = lanIps.map((ip) => `http://${ip}:${actualPort}`)

  await orchestrator.init()
  orchestrator.setLanUrls(lanUrls)

  return {
    app,
    server,
    orchestrator,
    port: actualPort,
    lanUrls,
    close: async () => {
      for (const ws of clients) {
        try {
          ws.close()
        } catch {}
      }
      clients.clear()
      wss.close()
      await orchestrator.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
}
