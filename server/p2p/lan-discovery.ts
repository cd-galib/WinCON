import dgram from 'node:dgram'
import os from 'node:os'
import type { NearbyLanPeer } from '../../shared/types.ts'

const DISCOVERY_PORT = 43220
const BROADCAST_INTERVAL_MS = 4000
const PEER_TTL_MS = 14000

interface BeaconPayload {
  app: 'wincon'
  instanceId: string
  displayName: string
  devicePubkey: string
  port: number
}

export function getLanAddresses(): string[] {
  const urls: string[] = []
  const nets = os.networkInterfaces()
  for (const list of Object.values(nets)) {
    if (!list) continue
    for (const info of list) {
      if (info.family === 'IPv4' && !info.internal) {
        urls.push(info.address)
      }
    }
  }
  return urls
}

export class LanDiscovery {
  private readonly instanceId: string
  private readonly devicePubkey: string
  private readonly port: number
  private displayName: string
  private enabled: boolean
  private readonly peers = new Map<string, NearbyLanPeer>()
  private readonly onChange: (peers: NearbyLanPeer[]) => void
  private socket: dgram.Socket | null = null
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(opts: {
    instanceId: string
    devicePubkey: string
    displayName: string
    port: number
    enabled: boolean
    onChange: (peers: NearbyLanPeer[]) => void
  }) {
    this.instanceId = opts.instanceId
    this.devicePubkey = opts.devicePubkey
    this.displayName = opts.displayName
    this.port = opts.port
    this.enabled = opts.enabled
    this.onChange = opts.onChange
  }

  setDisplayName(name: string): void {
    this.displayName = name
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return
    this.enabled = enabled
    if (enabled) this.start()
    else this.stop()
  }

  getNearbyPeers(): NearbyLanPeer[] {
    return Array.from(this.peers.values())
  }

  start(): void {
    if (!this.enabled || this.socket) return
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true })
      this.socket = sock

      sock.on('error', () => {
        // Non-fatal on restricted interfaces or port conflicts
      })

      sock.on('message', (buf, rinfo) => {
        try {
          const parsed = JSON.parse(buf.toString('utf8')) as Partial<BeaconPayload>
          if (
            parsed.app !== 'wincon' ||
            typeof parsed.instanceId !== 'string' ||
            parsed.instanceId === this.instanceId ||
            typeof parsed.displayName !== 'string' ||
            typeof parsed.devicePubkey !== 'string' ||
            typeof parsed.port !== 'number'
          ) {
            return
          }
          const prev = this.peers.get(parsed.instanceId)
          const next: NearbyLanPeer = {
            instanceId: parsed.instanceId,
            displayName: parsed.displayName.slice(0, 128),
            devicePubkey: parsed.devicePubkey,
            host: rinfo.address,
            port: parsed.port,
            lastSeenAt: Date.now()
          }
          this.peers.set(parsed.instanceId, next)
          if (
            !prev ||
            prev.displayName !== next.displayName ||
            prev.host !== next.host ||
            prev.port !== next.port
          ) {
            this.onChange(this.getNearbyPeers())
          }
        } catch {}
      })

      sock.bind(DISCOVERY_PORT, () => {
        try {
          sock.setBroadcast(true)
        } catch {}
        this.broadcast()
      })

      this.timer = setInterval(() => {
        this.prune()
        this.broadcast()
      }, BROADCAST_INTERVAL_MS)
      this.timer.unref?.()
    } catch {
      this.stop()
    }
  }

  private broadcast(): void {
    if (!this.socket || !this.enabled) return
    const payload = Buffer.from(
      JSON.stringify({
        app: 'wincon',
        instanceId: this.instanceId,
        displayName: this.displayName,
        devicePubkey: this.devicePubkey,
        port: this.port
      } satisfies BeaconPayload)
    )
    try {
      this.socket.send(payload, 0, payload.length, DISCOVERY_PORT, '255.255.255.255')
    } catch {}
  }

  private prune(): void {
    const cutoff = Date.now() - PEER_TTL_MS
    let changed = false
    for (const [id, peer] of this.peers) {
      if (peer.lastSeenAt < cutoff) {
        this.peers.delete(id)
        changed = true
      }
    }
    if (changed) this.onChange(this.getNearbyPeers())
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    if (this.socket) {
      try {
        this.socket.close()
      } catch {}
      this.socket = null
    }
    if (this.peers.size > 0) {
      this.peers.clear()
      this.onChange([])
    }
  }
}
