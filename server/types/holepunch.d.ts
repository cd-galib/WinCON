declare module 'hypercore-crypto' {
  export function randomBytes(size: number): Uint8Array
  export function keyPair(seed?: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array }
  export function hash(data: Uint8Array | readonly Uint8Array[]): Uint8Array
  export function discoveryKey(topic: Uint8Array): Uint8Array
  export function sign(message: Uint8Array, secretKey: Uint8Array): Uint8Array
  export function verify(message: Uint8Array, signature: Uint8Array, publicKey: Uint8Array): boolean
}

declare module 'hyperdht' {
  import type { EventEmitter } from 'node:events'
  export interface DHTSocket extends EventEmitter {
    publicKey: Uint8Array
    remotePublicKey: Uint8Array
    handshakeHash: Uint8Array
    rawStream?: { remoteHost?: string; remotePort?: number }
    destroy(err?: Error): void
    write(data: Uint8Array): boolean
  }
  export default class DHT extends EventEmitter {
    randomized?: boolean
    constructor(opts?: Record<string, unknown>)
    ready(): Promise<void>
    fullyBootstrapped(): Promise<void>
    connect(publicKey: Uint8Array, opts?: Record<string, unknown>): DHTSocket
    destroy(): Promise<void>
    address(): { host: string; port: number }
  }
}

declare module 'hyperdht/testnet.js' {
  export default function createTestnet(
    size?: number,
    opts?: Record<string, unknown>
  ): Promise<{
    bootstrap: Array<{ host: string; port: number }>
    destroy: () => Promise<void>
  }>
}

declare module 'hyperswarm' {
  import type { EventEmitter } from 'node:events'
  import type DHT from 'hyperdht'
  import type { DHTSocket } from 'hyperdht'

  export type PeerSocket = DHTSocket
  export interface PeerInfo {
    publicKey: Uint8Array
    client: boolean
    topics: Uint8Array[]
  }
  export interface Discovery {
    flushed(): Promise<void>
    destroy(): Promise<void>
  }
  export default class Hyperswarm extends EventEmitter {
    dht: DHT
    connecting: number
    keyPair: { publicKey: Uint8Array; secretKey: Uint8Array }
    constructor(opts?: Record<string, unknown>)
    join(topic: Uint8Array, opts?: { server?: boolean; client?: boolean }): Discovery
    leave(topic: Uint8Array): Promise<void>
    destroy(): Promise<void>
  }
}

declare module 'protomux' {
  export interface ProtomuxState {
    buffer: Uint8Array | null
    start: number
    end: number
  }
  export interface ProtomuxCodec<T> {
    preencode(state: ProtomuxState, value: T): void
    encode(state: ProtomuxState, value: T): void
    decode(state: ProtomuxState): T
  }
  export interface ProtomuxChannel {
    drained: boolean
    open(handshake?: unknown): void
    close(): void
    fullyOpened(): Promise<boolean>
    addMessage<T>(opts: {
      encoding: ProtomuxCodec<T> | unknown
      onmessage?: (msg: T) => void
    }): { send(msg: T): boolean }
  }
  export default class Protomux {
    static from(stream: unknown): Protomux
    createChannel(opts: {
      protocol: string
      onopen?: () => void
      onclose?: () => void
      ondrain?: () => void
    }): ProtomuxChannel | null
  }
}
