import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sea from 'node:sea'

declare global {
  var __WINCON_BUILD_ID__: string | undefined
  var __winconLoadAddon: ((addonName: string) => unknown) | undefined
}

const BUILD_ID =
  typeof __WINCON_BUILD_ID__ === 'string' && __WINCON_BUILD_ID__.length > 0
    ? __WINCON_BUILD_ID__
    : 'dev'

/**
 * Resolve the per-build cache directory used to hold extracted SEA assets and native addons.
 */
export function getRuntimeCacheDir(): string {
  const base =
    process.platform === 'win32'
      ? process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
      : os.tmpdir()
  return path.join(base, 'WinCON', `runtime-${BUILD_ID}`)
}

function ensureSeaAssetExtracted(assetKey: string): string {
  const targetPath = path.join(getRuntimeCacheDir(), ...assetKey.split('/'))
  const buf = Buffer.from(sea.getRawAsset(assetKey))

  let needsWrite = true
  try {
    const st = fs.statSync(targetPath)
    if (st.isFile() && st.size === buf.byteLength) {
      needsWrite = false
    }
  } catch {
    needsWrite = true
  }

  if (needsWrite) {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true })
    const tmp = `${targetPath}.${process.pid}.tmp`
    fs.writeFileSync(tmp, buf)
    try {
      fs.renameSync(tmp, targetPath)
    } catch {
      try {
        fs.unlinkSync(tmp)
      } catch {}
    }
  }

  return targetPath
}

/**
 * Extract all embedded frontend assets when running inside a Node.js SEA binary.
 */
export function extractSeaDistDir(): string | undefined {
  if (!sea.isSea()) return undefined
  for (const key of sea.getAssetKeys()) {
    ensureSeaAssetExtracted(key)
  }
  return path.join(getRuntimeCacheDir(), 'dist')
}

globalThis.__winconLoadAddon = (addonName: string): unknown => {
  const addonPath = sea.isSea()
    ? ensureSeaAssetExtracted(`addons/${addonName}`)
    : path.resolve(
        process.cwd(),
        'node_modules',
        addonName.replace(/\.node$/, ''),
        'prebuilds',
        `${process.platform}-${process.arch}`,
        addonName
      )

  const mod = { exports: {} } as NodeModule
  process.dlopen(mod, addonPath)
  return mod.exports
}
