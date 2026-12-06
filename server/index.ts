import { exec } from 'node:child_process'
import { createWinConServer } from './app.ts'
import { AppStorage } from './storage/store.ts'

function parseArgs(argv: string[]): {
  port: number
  dataDir?: string
  open: boolean
  lanControl: boolean
} {
  let port = Number.parseInt(process.env.PORT ?? '4321', 10) || 4321
  let dataDir: string | undefined
  let open = false
  let lanControl = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '--port' && argv[i + 1]) {
      port = Number.parseInt(argv[++i]!, 10) || port
    } else if (arg.startsWith('--port=')) {
      port = Number.parseInt(arg.slice('--port='.length), 10) || port
    } else if (arg === '--data-dir' && argv[i + 1]) {
      dataDir = argv[++i]
    } else if (arg.startsWith('--data-dir=')) {
      dataDir = arg.slice('--data-dir='.length)
    } else if (arg === '--open') {
      open = true
    } else if (arg === '--lan-control') {
      lanControl = true
    }
  }

  return { port, dataDir, open, lanControl }
}

function openBrowser(url: string): void {
  const cmd =
    process.platform === 'win32'
      ? `start "" "${url}"`
      : process.platform === 'darwin'
        ? `open "${url}"`
        : `xdg-open "${url}"`
  exec(cmd, () => {})
}

const args = parseArgs(process.argv.slice(2))
const storage = new AppStorage(args.dataDir)

const instance = await createWinConServer({
  storage,
  port: args.port,
  allowLanControl: args.lanControl
})

const localUrl = `http://localhost:${instance.port}`
console.log(`\nWinCON is running!`)
console.log(`  Local UI : ${localUrl}`)
for (const u of instance.lanUrls) {
  console.log(`  LAN Link : ${u}`)
}
console.log(`  Data Dir : ${storage.rootDir}\n`)

if (args.open) {
  openBrowser(localUrl)
}

const shutdown = async () => {
  console.log('\nShutting down WinCON...')
  await instance.close()
  process.exit(0)
}

process.once('SIGINT', () => void shutdown())
process.once('SIGTERM', () => void shutdown())
