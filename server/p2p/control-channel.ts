import Protomux from 'protomux'
import c from 'compact-encoding'
import type { PeerSocket } from 'hyperswarm'
import {
  CONTROL_PROTOCOL,
  isValidControlMessage,
  type PeerControlMessage
} from './protocol.ts'

export type PeerControlHandler = (message: PeerControlMessage) => void

export class PeerControlChannel {
  private readonly message: { send: (msg: PeerControlMessage) => boolean }
  private opened = false
  private closed = false
  private readonly pending: PeerControlMessage[] = []

  private constructor(message: { send: (msg: PeerControlMessage) => boolean }) {
    this.message = message
  }

  static create(
    socket: PeerSocket,
    onmessage: PeerControlHandler
  ): PeerControlChannel | null {
    const mux = Protomux.from(socket)
    let instance: PeerControlChannel | null = null

    const channel = mux.createChannel({
      protocol: CONTROL_PROTOCOL,
      onopen: () => {
        instance?.flush()
      },
      onclose: () => {
        if (instance) instance.closed = true
      }
    })

    if (!channel) return null

    const msg = channel.addMessage<PeerControlMessage>({
      encoding: c.json,
      onmessage: (raw: unknown) => {
        if (!isValidControlMessage(raw)) {
          return
        }
        onmessage(raw)
      }
    })

    instance = new PeerControlChannel(msg)
    channel.open()
    return instance
  }

  send(message: PeerControlMessage): void {
    if (this.closed) return
    if (!this.opened) {
      this.pending.push(message)
      return
    }
    this.message.send(message)
  }

  private flush(): void {
    if (this.closed) return
    this.opened = true
    const queue = this.pending.splice(0)
    for (const msg of queue) {
      this.message.send(msg)
    }
  }
}
