import b4a from 'b4a'
import crypto from 'hypercore-crypto'
import DHT from 'hyperdht'
import Hyperswarm, { type PeerInfo, type PeerSocket } from 'hyperswarm'
import type { ConnectStage } from '../../shared/types.ts'
import { parseRelayCode } from '../../shared/validation.ts'
import { PeerControlChannel } from './control-channel.ts'
import { PeerDrive } from './drive.ts'
import type { PeerControlMessage } from './protocol.ts'

export interface PeerSession {
  socket: PeerSocket
  peerKey: string
  controlChannel: PeerControlChannel
  handshakeHash: Uint8Array | null
  drive: PeerDrive | null
  connectionType: 'direct' | 'relay'
}

export interface TransferSwarmCallbacks {
  onPeerConnected: (session: PeerSession) => void
  onPeerDisconnected: (peerKey: string, remainingCount: number) => void
  onControlMessage: (message: PeerControlMessage, session: PeerSession) => void
  onStageChange?: (stage: ConnectStage) => void
}

export interface SwarmOptions {
  drive?: boolean
  bootstrap?: Array<{ host: string; port: number }>
}

function detectConnectionType(
  socket: PeerSocket,
  relayHost: string | null
): 'direct' | 'relay' {
  if (!relayHost) return 'direct'
  const raw = (socket as unknown as { rawStream?: { remoteHost?: string } }).rawStream
  const remoteHost = raw?.remoteHost?.toLowerCase() ?? ''
  if (remoteHost && remoteHost === relayHost.split(':')[0]?.toLowerCase()) {
    return 'relay'
  }
  return 'direct'
}

export class TransferSwarm {
  private swarm: Hyperswarm | null = null
  private readonly sessions = new Map<PeerSocket, PeerSession>()
  private readonly callbacks: TransferSwarmCallbacks
  private readonly driveEnabled: boolean
  private readonly bootstrap?: Array<{ host: string; port: number }>
  private relayKey: Uint8Array | null = null
  private relayHost: string | null = null
  private currentDiscovery: Uint8Array | null = null

  constructor(callbacks: TransferSwarmCallbacks, options: SwarmOptions = {}) {
    this.callbacks = callbacks
    this.driveEnabled = options.drive ?? true
    this.bootstrap = options.bootstrap
  }

  setRelay(mode: 'direct' | 'custom', customRelayCode: string): void {
    if (mode === 'custom') {
      const parsed = parseRelayCode(customRelayCode)
      if (parsed) {
        this.relayKey = b4a.from(parsed.keyHex, 'hex')
        this.relayHost = parsed.host
        return
      }
    }
    this.relayKey = null
    this.relayHost = null
  }

  private ensureSwarm(): Hyperswarm {
    if (this.swarm) return this.swarm
    this.swarm = new Hyperswarm({
      ...(this.bootstrap ? { bootstrap: this.bootstrap } : {}),
      relayThrough: (force: boolean, swarm: { dht?: { randomized?: boolean } }) => {
        if (!this.relayKey) return null
        if (force || swarm?.dht?.randomized) {
          this.callbacks.onStageChange?.('relaying')
          return [this.relayKey]
        }
        return null
      }
    })

    this.swarm.on('connection', (socket: PeerSocket, info: PeerInfo) => {
      this.handleConnection(socket, info)
    })

    this.swarm.on('update', () => {
      if (this.swarm && this.swarm.connecting > 0 && this.sessions.size === 0) {
        this.callbacks.onStageChange?.('handshaking')
      }
    })

    return this.swarm
  }

  private handleConnection(socket: PeerSocket, info: PeerInfo): void {
    const peerKey = b4a.toString(info.publicKey, 'hex')
    let session: PeerSession | null = null

    const controlChannel = PeerControlChannel.create(socket, (message) => {
      if (!session) return
      this.callbacks.onControlMessage(message, session)
    })

    if (!controlChannel) {
      try {
        socket.destroy()
      } catch {}
      return
    }

    const handshakeHash =
      (socket as unknown as { handshakeHash?: Uint8Array }).handshakeHash ?? null

    session = {
      socket,
      peerKey,
      controlChannel,
      handshakeHash,
      drive: this.driveEnabled ? PeerDrive.create(socket) : null,
      connectionType: detectConnectionType(socket, this.relayHost)
    }

    this.sessions.set(socket, session)
    this.callbacks.onPeerConnected(session)

    const onEnd = () => this.cleanupPeer(socket)
    socket.on('close', onEnd)
    socket.on('error', onEnd)
  }

  private cleanupPeer(socket: PeerSocket): void {
    const session = this.sessions.get(socket)
    if (!session) return
    this.sessions.delete(socket)
    session.drive?.destroy()
    this.callbacks.onPeerDisconnected(session.peerKey, this.sessions.size)
  }

  async host(topicHex: string): Promise<void> {
    await this.leaveCurrent()
    const swarm = this.ensureSwarm()
    await swarm.dht.ready()
    const topic = b4a.from(topicHex, 'hex')
    const discoveryKey = crypto.discoveryKey(topic)
    this.currentDiscovery = discoveryKey
    const disc = swarm.join(discoveryKey, { server: true, client: false })
    await disc.flushed()
  }

  async join(topicHex: string): Promise<void> {
    await this.leaveCurrent()
    this.callbacks.onStageChange?.('searching')
    const swarm = this.ensureSwarm()
    await swarm.dht.ready()
    const topic = b4a.from(topicHex, 'hex')
    const discoveryKey = crypto.discoveryKey(topic)
    this.currentDiscovery = discoveryKey
    const disc = swarm.join(discoveryKey, { server: false, client: true })
    await disc.flushed()
  }

  async joinBidirectional(topicBuf: Uint8Array): Promise<void> {
    const swarm = this.ensureSwarm()
    await swarm.dht.ready()
    const discoveryKey = crypto.discoveryKey(topicBuf)
    this.currentDiscovery = discoveryKey
    const disc = swarm.join(discoveryKey, { server: true, client: true })
    await disc.flushed()
  }

  getPeers(): PeerSession[] {
    return Array.from(this.sessions.values())
  }

  getPeerByKey(peerKey: string): PeerSession | undefined {
    for (const s of this.sessions.values()) {
      if (s.peerKey === peerKey) return s
    }
    return undefined
  }

  async leaveCurrent(): Promise<void> {
    for (const [socket, session] of this.sessions) {
      session.drive?.destroy()
      try {
        socket.destroy()
      } catch {}
    }
    this.sessions.clear()

    if (this.swarm && this.currentDiscovery) {
      const old = this.currentDiscovery
      this.currentDiscovery = null
      try {
        await this.swarm.leave(old)
      } catch {}
    }
  }

  async destroy(): Promise<void> {
    await this.leaveCurrent()
    if (this.swarm) {
      const s = this.swarm
      this.swarm = null
      try {
        await s.destroy()
      } catch {}
    }
  }

  static async testRelay(
    relayCode: string,
    bootstrap?: Array<{ host: string; port: number }>
  ): Promise<{ ok: boolean; latencyMs?: number; message: string }> {
    const parsed = parseRelayCode(relayCode)
    if (!parsed) {
      return { ok: false, message: 'Invalid relay code format (expected relay:<64-hex>@host)' }
    }
    const dht = new DHT(bootstrap ? { bootstrap } : undefined)
    const started = Date.now()
    try {
      await dht.ready()
      const socket = dht.connect(b4a.from(parsed.keyHex, 'hex'))
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          try {
            socket.destroy()
          } catch {}
          reject(new Error('Relay connection timed out'))
        }, 7000)
        socket.once('open', () => {
          clearTimeout(timer)
          try {
            socket.destroy()
          } catch {}
          resolve()
        })
        socket.once('error', (err: Error) => {
          clearTimeout(timer)
          reject(err)
        })
      })
      const latencyMs = Date.now() - started
      return { ok: true, latencyMs, message: `Relay reachable (${latencyMs} ms)` }
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Relay unreachable'
      }
    } finally {
      try {
        await dht.destroy()
      } catch {}
    }
  }
}
