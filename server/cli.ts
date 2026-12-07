import { exec } from 'node:child_process'
import http from 'node:http'
import { createWinConServer } from './app.ts'
import { AppStorage } from './storage/store.ts'

export interface CliOptions {
  port: number
  explicitPort: boolean
  dataDir?: string
  open: boolean
  lanControl: boolean
  help: boolean
  version: boolean
}

/**
 * Parse WinCON server CLI arguments.
 */
export function parseCliArgs(
  argv: string[],
  opts?: { defaultOpen?: boolean }
): CliOptions {
  let port = Number.parseInt(process.env.PORT ?? '4321', 10) || 4321
  let explicitPort = false
  let dataDir: string | undefined
  let open = opts?.defaultOpen === true
  let lanControl = false
  let help = false
  let version = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '--port' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[++i]!, 10)
      if (parsed > 0) {
        port = parsed
        explicitPort = true
      }
    } else if (arg.startsWith('--port=')) {
      const parsed = Number.parseInt(arg.slice('--port='.length), 10)
      if (parsed > 0) {
        port = parsed
        explicitPort = true
      }
    } else if (arg === '--data-dir' && argv[i + 1]) {
      dataDir = argv[++i]
    } else if (arg.startsWith('--data-dir=')) {
      dataDir = arg.slice('--data-dir='.length)
    } else if (arg === '--open') {
      open = true
    } else if (arg === '--no-open') {
      open = false
    } else if (arg === '--lan-control') {
      lanControl = true
    } else if (arg === '--help' || arg === '-h') {
      help = true
    } else if (arg === '--version' || arg === '-v') {
      version = true
    }
  }

  return { port, explicitPort, dataDir, open, lanControl, help, version }
}

/**
 * Print CLI usage information.
 */
export function printCliHelp(exeName: string): void {
  console.log(`Usage: ${exeName} [options]

Options:
  --port <number>     Port to listen on (default: 4321)
  --data-dir <path>   Custom identity and settings storage directory
  --open              Open the WinCON UI in the default browser
  --no-open           Do not automatically open the browser
  --lan-control       Allow dashboard control from non-loopback LAN devices
  -v, --version       Show version number
  -h, --help          Show this help message`)
}

/**
 * Open a URL in the user's default web browser.
 */
export function openBrowser(url: string): void {
  const cmd =
    process.platform === 'win32'
      ? `start "" "${url}"`
      : process.platform === 'darwin'
        ? `open "${url}"`
        : `xdg-open "${url}"`
  exec(cmd, () => {})
}

function probeExistingWinCon(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/api/state`, (res) => {
      if (res.statusCode !== 200) {
        res.resume()
        resolve(false)
        return
      }
      let raw = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => {
        raw += chunk
      })
      res.on('end', () => {
        try {
          const parsed = JSON.parse(raw) as { appName?: string }
          resolve(parsed.appName === 'WinCON')
        } catch {
          resolve(false)
        }
      })
    })
    req.setTimeout(1500, () => {
      req.destroy()
      resolve(false)
    })
    req.on('error', () => resolve(false))
  })
}

function isAddrInUse(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === 'EADDRINUSE'
  )
}

/**
 * Start the WinCON HTTP + P2P server, print URLs, and handle graceful shutdown.
 */
export async function startWinConCli(opts: {
  cli: CliOptions
  distDir?: string
  fallbackOnBusy?: boolean
}): Promise<void> {
  if (opts.fallbackOnBusy && !opts.cli.explicitPort) {
    const alreadyRunning = await probeExistingWinCon(opts.cli.port)
    if (alreadyRunning) {
      const existingUrl = `http://localhost:${opts.cli.port}`
      console.log(`\nWinCON is already running at ${existingUrl}`)
      if (opts.cli.open) {
        openBrowser(existingUrl)
      }
      return
    }
  }

  const storage = new AppStorage(opts.cli.dataDir)

  let instance: Awaited<ReturnType<typeof createWinConServer>>
  try {
    instance = await createWinConServer({
      storage,
      port: opts.cli.port,
      allowLanControl: opts.cli.lanControl,
      distDir: opts.distDir
    })
  } catch (err) {
    if (opts.fallbackOnBusy && !opts.cli.explicitPort && isAddrInUse(err)) {
      console.log(`Port ${opts.cli.port} is busy; choosing an available port...`)
      instance = await createWinConServer({
        storage,
        port: 0,
        allowLanControl: opts.cli.lanControl,
        distDir: opts.distDir
      })
    } else {
      throw err
    }
  }

  const localUrl = `http://localhost:${instance.port}`
  console.log(`\nWinCON is running!`)
  console.log(`  Local UI : ${localUrl}`)
  for (const u of instance.lanUrls) {
    console.log(`  LAN Link : ${u}`)
  }
  console.log(`  Data Dir : ${storage.rootDir}\n`)

  if (opts.cli.open) {
    openBrowser(localUrl)
  }

  const shutdown = async () => {
    console.log('\nShutting down WinCON...')
    await instance.close()
    process.exit(0)
  }

  process.once('SIGINT', () => void shutdown())
  process.once('SIGTERM', () => void shutdown())
}
