import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'hypercore-crypto'
import b4a from 'b4a'
import type { AppSettings, PairedDevice } from '../../shared/types.ts'
import { sanitizeFileName } from '../../shared/validation.ts'

export interface DeviceIdentity {
  publicKey: Uint8Array
  secretKey: Uint8Array
  publicKeyHex: string
  displayName: string
  deviceType: 'desktop'
}

export function resolveDataRoot(customDir?: string): string {
  if (customDir && customDir.trim().length > 0) {
    return path.resolve(customDir)
  }
  if (process.env.WINCON_DATA_DIR) {
    return path.resolve(process.env.WINCON_DATA_DIR)
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
    return path.join(appData, 'WinCON')
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'WinCON')
  }
  return path.join(os.homedir(), '.config', 'WinCON')
}

export function defaultDownloadDir(): string {
  return path.join(os.homedir(), 'Downloads', 'WinCON')
}

async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  await fs.promises.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
  await fs.promises.rename(tmp, filePath)
}

function readJsonSync<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T
  } catch {
    return null
  }
}

export class AppStorage {
  readonly rootDir: string
  readonly stagingDir: string
  private readonly identityPath: string
  private readonly settingsPath: string
  private readonly peersPath: string

  constructor(customRoot?: string) {
    this.rootDir = resolveDataRoot(customRoot)
    this.stagingDir = path.join(this.rootDir, 'staging')
    this.identityPath = path.join(this.rootDir, 'identity.json')
    this.settingsPath = path.join(this.rootDir, 'settings.json')
    this.peersPath = path.join(this.rootDir, 'paired-devices.json')
    fs.mkdirSync(this.rootDir, { recursive: true })
    fs.mkdirSync(this.stagingDir, { recursive: true })
  }

  loadOrCreateIdentity(): DeviceIdentity {
    const existing = readJsonSync<{
      publicKeyHex?: string
      secretKeyHex?: string
      displayName?: string
    }>(this.identityPath)

    if (
      existing &&
      typeof existing.publicKeyHex === 'string' &&
      typeof existing.secretKeyHex === 'string' &&
      existing.publicKeyHex.length === 64 &&
      existing.secretKeyHex.length === 128
    ) {
      return {
        publicKey: b4a.from(existing.publicKeyHex, 'hex'),
        secretKey: b4a.from(existing.secretKeyHex, 'hex'),
        publicKeyHex: existing.publicKeyHex,
        displayName:
          typeof existing.displayName === 'string' && existing.displayName.trim()
            ? existing.displayName.trim()
            : os.hostname() || 'WinCON Device',
        deviceType: 'desktop'
      }
    }

    const kp = crypto.keyPair()
    const publicKeyHex = b4a.toString(kp.publicKey, 'hex')
    const secretKeyHex = b4a.toString(kp.secretKey, 'hex')
    const displayName = sanitizeFileName(os.hostname() || 'WinCON Device', 'WinCON Device')

    fs.mkdirSync(this.rootDir, { recursive: true })
    fs.writeFileSync(
      this.identityPath,
      JSON.stringify({ publicKeyHex, secretKeyHex, displayName }, null, 2),
      'utf8'
    )

    return {
      publicKey: kp.publicKey,
      secretKey: kp.secretKey,
      publicKeyHex,
      displayName,
      deviceType: 'desktop'
    }
  }

  async updateIdentityDisplayName(displayName: string): Promise<void> {
    const existing = readJsonSync<Record<string, unknown>>(this.identityPath) ?? {}
    await writeJsonAtomic(this.identityPath, {
      ...existing,
      displayName
    })
  }

  loadSettings(defaultName: string): AppSettings {
    const raw = readJsonSync<Partial<AppSettings>>(this.settingsPath)
    const downloadDir =
      typeof raw?.downloadDir === 'string' && raw.downloadDir.trim().length > 0
        ? raw.downloadDir
        : defaultDownloadDir()

    fs.mkdirSync(downloadDir, { recursive: true })

    return {
      displayName:
        typeof raw?.displayName === 'string' && raw.displayName.trim().length > 0
          ? raw.displayName.trim().slice(0, 128)
          : defaultName,
      downloadDir,
      autoAcceptFromPaired: raw?.autoAcceptFromPaired === true,
      theme:
        raw?.theme === 'light' || raw?.theme === 'dark' || raw?.theme === 'system'
          ? raw.theme
          : 'system',
      relayMode: raw?.relayMode === 'custom' ? 'custom' : 'direct',
      customRelayCode: typeof raw?.customRelayCode === 'string' ? raw.customRelayCode : '',
      lanDiscoveryEnabled: raw?.lanDiscoveryEnabled !== false
    }
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    fs.mkdirSync(settings.downloadDir, { recursive: true })
    await writeJsonAtomic(this.settingsPath, settings)
  }

  loadPairedDevices(): PairedDevice[] {
    const raw = readJsonSync<PairedDevice[]>(this.peersPath)
    if (!Array.isArray(raw)) return []
    return raw.filter(
      (p) =>
        p &&
        typeof p.publicKey === 'string' &&
        p.publicKey.length === 64 &&
        typeof p.displayName === 'string'
    )
  }

  async savePairedDevices(peers: PairedDevice[]): Promise<void> {
    await writeJsonAtomic(this.peersPath, peers)
  }

  async cleanStaging(): Promise<void> {
    try {
      await fs.promises.rm(this.stagingDir, { recursive: true, force: true })
      await fs.promises.mkdir(this.stagingDir, { recursive: true })
    } catch {}
  }
}
