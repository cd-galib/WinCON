import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const rootDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(path.join(rootDir, 'package.json'))
const esbuild = require('esbuild')

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walkFiles(full, out)
    } else if (entry.isFile()) {
      out.push(full)
    }
  }
  return out
}

function hashInputs(files) {
  const h = crypto.createHash('sha256')
  for (const file of files) {
    h.update(path.relative(rootDir, file).replace(/\\/g, '/'))
    h.update(fs.readFileSync(file))
  }
  return h.digest('hex').slice(0, 16)
}

const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'))

console.log('1/4 Building frontend assets and typechecking...')
execFileSync(process.execPath, [path.join(rootDir, 'node_modules/vite/bin/vite.js'), 'build'], {
  cwd: rootDir,
  stdio: 'inherit'
})
execFileSync(process.execPath, [path.join(rootDir, 'node_modules/typescript/bin/tsc'), '--noEmit'], {
  cwd: rootDir,
  stdio: 'inherit'
})

const distDir = path.join(rootDir, 'dist')
const distFiles = walkFiles(distDir)
if (distFiles.length === 0) {
  throw new Error('dist/ is empty after build')
}

const platformArch = `${process.platform}-${process.arch}`
const addons = [
  {
    name: 'sodium-native.node',
    fullPath: path.join(rootDir, 'node_modules/sodium-native/prebuilds', platformArch, 'sodium-native.node')
  },
  {
    name: 'udx-native.node',
    fullPath: path.join(rootDir, 'node_modules/udx-native/prebuilds', platformArch, 'udx-native.node')
  }
]
for (const addon of addons) {
  if (!fs.existsSync(addon.fullPath)) {
    throw new Error(`Missing native addon for ${platformArch}: ${addon.fullPath}`)
  }
}

const serverFiles = walkFiles(path.join(rootDir, 'server')).concat(walkFiles(path.join(rootDir, 'shared')))
const buildId = hashInputs([...distFiles, ...addons.map((a) => a.fullPath), ...serverFiles])

const releaseDir = path.join(rootDir, 'release')
const stageDir = path.join(releaseDir, '.build')
fs.rmSync(stageDir, { recursive: true, force: true })
fs.mkdirSync(stageDir, { recursive: true })

const bundlePath = path.join(stageDir, 'wincon-sea.cjs')
const nativeAddonPlugin = {
  name: 'wincon-native-addons',
  setup(build) {
    build.onLoad({ filter: /node_modules[\\/]sodium-native[\\/]binding\.js$/ }, () => ({
      contents: "module.exports = globalThis.__winconLoadAddon('sodium-native.node');",
      loader: 'js'
    }))
    build.onLoad({ filter: /node_modules[\\/]udx-native[\\/]binding\.js$/ }, () => ({
      contents: "module.exports = globalThis.__winconLoadAddon('udx-native.node');",
      loader: 'js'
    }))
  }
}

console.log('2/4 Bundling server runtime with esbuild...')
await esbuild.build({
  entryPoints: [path.join(rootDir, 'server/sea-entry.ts')],
  bundle: true,
  platform: 'node',
  target: 'node26',
  format: 'cjs',
  outfile: bundlePath,
  plugins: [nativeAddonPlugin],
  define: {
    __WINCON_BUILD_ID__: JSON.stringify(buildId),
    __WINCON_VERSION__: JSON.stringify(pkg.version || '1.0.0')
  },
  logLevel: 'info'
})

const assets = {}
for (const fullPath of distFiles) {
  const rel = path.relative(distDir, fullPath).replace(/\\/g, '/')
  assets[`dist/${rel}`] = fullPath
}
for (const addon of addons) {
  assets[`addons/${addon.name}`] = addon.fullPath
}

const exeName = process.platform === 'win32' ? 'WinCON.exe' : 'WinCON'
const outputExe = path.join(releaseDir, exeName)
const seaConfigPath = path.join(stageDir, 'sea-config.json')
fs.writeFileSync(
  seaConfigPath,
  JSON.stringify(
    {
      main: bundlePath,
      mainFormat: 'commonjs',
      output: outputExe,
      disableExperimentalSEAWarning: true,
      useSnapshot: false,
      useCodeCache: false,
      assets
    },
    null,
    2
  ),
  'utf8'
)

console.log(`3/4 Building standalone executable (${exeName})...`)
execFileSync(process.execPath, ['--build-sea', seaConfigPath], {
  cwd: rootDir,
  stdio: 'inherit'
})

console.log('4/4 Cleaning staging artifacts...')
fs.rmSync(stageDir, { recursive: true, force: true })

const sizeMb = (fs.statSync(outputExe).size / (1024 * 1024)).toFixed(1)
console.log(`\nBuilt ${outputExe} (${sizeMb} MB)`)
