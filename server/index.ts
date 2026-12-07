import { parseCliArgs, printCliHelp, startWinConCli } from './cli.ts'

const cli = parseCliArgs(process.argv.slice(2), { defaultOpen: false })
if (cli.help) {
  printCliHelp('node --experimental-strip-types server/index.ts')
  process.exit(0)
}
if (cli.version) {
  console.log('WinCON v1.0.0')
  process.exit(0)
}

await startWinConCli({ cli })
