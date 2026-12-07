import './sea-runtime.ts'
import readline from 'node:readline'
import sea from 'node:sea'
import { parseCliArgs, printCliHelp, startWinConCli } from './cli.ts'
import { extractSeaDistDir } from './sea-runtime.ts'

declare global {
  var __WINCON_VERSION__: string | undefined
}

const APP_VERSION =
  typeof __WINCON_VERSION__ === 'string' && __WINCON_VERSION__.length > 0
    ? __WINCON_VERSION__
    : '1.0.0'

function waitForEnterIfInteractive(): Promise<void> {
  if (!process.stdin.isTTY) return Promise.resolve()
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
    rl.question('\nPress Enter to exit...', () => {
      rl.close()
      resolve()
    })
  })
}

async function main(): Promise<void> {
  const cli = parseCliArgs(process.argv.slice(2), { defaultOpen: sea.isSea() })
  if (cli.help) {
    printCliHelp('WinCON.exe')
    return
  }
  if (cli.version) {
    console.log(`WinCON v${APP_VERSION}`)
    return
  }

  const distDir = extractSeaDistDir()
  await startWinConCli({
    cli,
    distDir,
    fallbackOnBusy: sea.isSea()
  })
}

main().catch(async (err) => {
  console.error('\nFailed to start WinCON:', err instanceof Error ? err.message : err)
  await waitForEnterIfInteractive()
  process.exit(1)
})
