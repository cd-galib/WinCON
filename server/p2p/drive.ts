import fs from 'node:fs'
import path from 'node:path'
import b4a from 'b4a'
import c from 'compact-encoding'
import crypto from 'hypercore-crypto'
import Protomux from 'protomux'
import type { PeerSocket } from 'hyperswarm'
import { isPathSafe } from '../../shared/validation.ts'
import {
  chunkFrameEncoding,
  DRIVE_PROTOCOL,
  type ChunkFrame,
  type DriveControlMsg
} from './protocol.ts'

export const DEFAULT_CHUNK_SIZE = 64 * 1024 // 64 KB chunks

interface ActiveReceiveSession {
  onControl: (msg: DriveControlMsg) => void
  onChunk: (frame: ChunkFrame) => void
}

export interface ReceiveCallbacks {
  onProgress: (bytesTransferred: number, totalBytes: number, speedBps: number) => void
}

export interface PartialTransferRecord {
  partPath: string
  finalPath: string
  chunkSize: number
  totalSize: number
  totalChunks: number
  receivedChunks: Set<number>
  bytesReceived: number
}

async function resolveUniqueTargetPath(targetPath: string): Promise<string> {
  if (!fs.existsSync(targetPath)) return targetPath
  const dir = path.dirname(targetPath)
  const ext = path.extname(targetPath)
  const stem = path.basename(targetPath, ext)
  for (let i = 1; i < 10000; i++) {
    const candidate = path.join(dir, `${stem} (${i})${ext}`)
    if (!fs.existsSync(candidate)) return candidate
  }
  return path.join(dir, `${stem}-${Date.now()}${ext}`)
}

export class PeerDrive {
  private readonly channel: ReturnType<Protomux['createChannel']>
  private readonly controlMsg: { send: (msg: DriveControlMsg) => boolean }
  private readonly chunkMsg: { send: (frame: ChunkFrame) => boolean }
  private readonly receiveSessions = new Map<string, ActiveReceiveSession>()
  private readonly partials = new Map<string, PartialTransferRecord>()
  private readonly activeSends = new Map<string, AbortController>()
  private readonly drainWaiters: (() => void)[] = []
  private destroyed = false

  readonly supported: Promise<boolean>

  private constructor(
    channel: NonNullable<ReturnType<Protomux['createChannel']>>
  ) {
    this.channel = channel
    this.controlMsg = channel.addMessage<DriveControlMsg>({
      encoding: c.json,
      onmessage: (msg: DriveControlMsg) => {
        if (!msg || typeof msg.transferId !== 'string') return
        this.receiveSessions.get(msg.transferId)?.onControl(msg)
      }
    })
    this.chunkMsg = channel.addMessage({
      encoding: chunkFrameEncoding,
      onmessage: (frame: ChunkFrame) => {
        if (!frame || typeof frame.transferId !== 'string') return
        this.receiveSessions.get(frame.transferId)?.onChunk(frame)
      }
    })
    channel.open()
    this.supported = channel.fullyOpened()
  }

  static create(socket: PeerSocket): PeerDrive | null {
    const mux = Protomux.from(socket)
    let drive: PeerDrive | null = null
    const channel = mux.createChannel({
      protocol: DRIVE_PROTOCOL,
      ondrain: () => {
        drive?.releaseDrainWaiters()
      },
      onclose: () => {
        drive?.handleClose()
      }
    })
    if (!channel) return null
    drive = new PeerDrive(channel)
    return drive
  }

  private releaseDrainWaiters(): void {
    const waiters = this.drainWaiters.splice(0)
    for (const resolve of waiters) resolve()
  }

  private handleClose(): void {
    this.destroyed = true
    this.releaseDrainWaiters()
    for (const ac of this.activeSends.values()) {
      ac.abort()
    }
    this.activeSends.clear()
    for (const [transferId, sess] of this.receiveSessions) {
      sess.onControl({ type: 'cancel', transferId, reason: 'Peer disconnected' })
    }
    this.receiveSessions.clear()
  }

  private waitForDrain(signal?: AbortSignal): Promise<void> {
    if (this.destroyed || !this.channel || this.channel.drained || signal?.aborted) {
      return Promise.resolve()
    }
    return new Promise((resolve) => {
      const done = () => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }
      const onAbort = () => {
        const idx = this.drainWaiters.indexOf(done)
        if (idx !== -1) this.drainWaiters.splice(idx, 1)
        done()
      }
      this.drainWaiters.push(done)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  cancelSend(fileId: string): void {
    const prev = this.activeSends.get(fileId)
    if (prev) {
      prev.abort()
      this.activeSends.delete(fileId)
    }
  }

  async serveFile(
    fileId: string,
    localPath: string | null,
    expectedSize: number,
    startChunk = 0
  ): Promise<void> {
    this.cancelSend(fileId)
    const ac = new AbortController()
    this.activeSends.set(fileId, ac)

    try {
      const ok = await this.supported
      if (!ok || this.destroyed || ac.signal.aborted) return

      if (!localPath || !fs.existsSync(localPath)) {
        this.controlMsg.send({
          type: 'cancel',
          transferId: fileId,
          reason: 'File is no longer available on sender'
        })
        return
      }

      const stat = await fs.promises.stat(localPath)
      if (!stat.isFile()) {
        this.controlMsg.send({
          type: 'cancel',
          transferId: fileId,
          reason: 'Source path is not a file'
        })
        return
      }

      const totalSize = stat.size
      if (totalSize !== expectedSize) {
        this.controlMsg.send({
          type: 'cancel',
          transferId: fileId,
          reason: 'File size changed on sender'
        })
        return
      }

      const chunkSize = DEFAULT_CHUNK_SIZE
      const totalChunks = totalSize === 0 ? 0 : Math.ceil(totalSize / chunkSize)
      const safeStart = Math.max(0, Math.min(startChunk, totalChunks))

      this.controlMsg.send({
        type: 'start',
        transferId: fileId,
        totalSize,
        chunkSize,
        totalChunks
      })

      if (totalSize > 0 && safeStart < totalChunks) {
        const fh = await fs.promises.open(localPath, 'r')
        const buf = b4a.allocUnsafe(chunkSize)
        try {
          for (let index = safeStart; index < totalChunks; index++) {
            if (this.destroyed || ac.signal.aborted) return
            const offset = index * chunkSize
            const toRead = Math.min(chunkSize, totalSize - offset)
            const { bytesRead } = await fh.read(buf, 0, toRead, offset)
            if (bytesRead <= 0) break

            const slice = b4a.from(buf.subarray(0, bytesRead))
            const hash = crypto.hash(slice)
            const drained = this.chunkMsg.send({
              transferId: fileId,
              index,
              hash,
              data: slice
            })
            if (!drained) {
              await this.waitForDrain(ac.signal)
            }
          }
        } finally {
          await fh.close()
        }
      }

      if (!this.destroyed && !ac.signal.aborted) {
        this.controlMsg.send({ type: 'done', transferId: fileId })
      }
    } catch (err) {
      if (!this.destroyed && !ac.signal.aborted) {
        this.controlMsg.send({
          type: 'cancel',
          transferId: fileId,
          reason: err instanceof Error ? err.message : String(err)
        })
      }
    } finally {
      if (this.activeSends.get(fileId) === ac) {
        this.activeSends.delete(fileId)
      }
    }
  }

  getResumeChunkIndex(fileId: string): number {
    const partial = this.partials.get(fileId)
    if (!partial) return 0
    let idx = 0
    while (partial.receivedChunks.has(idx)) idx++
    return idx
  }

  async discardPartial(fileId: string): Promise<void> {
    const partial = this.partials.get(fileId)
    if (!partial) return
    this.partials.delete(fileId)
    try {
      await fs.promises.rm(partial.partPath, { force: true })
    } catch {}
  }

  async receiveFile(
    fileId: string,
    targetPath: string,
    expectedSize: number,
    callbacks: ReceiveCallbacks,
    signal?: AbortSignal
  ): Promise<{ savedTo: string; verified: boolean }> {
    if (!isPathSafe(targetPath)) {
      throw new Error('Unsafe target file path')
    }
    const ok = await this.supported
    if (!ok || this.destroyed) {
      throw new Error('Peer drive channel unavailable')
    }

    await fs.promises.mkdir(path.dirname(targetPath), { recursive: true })

    let partial = this.partials.get(fileId)
    if (!partial) {
      const finalPath = await resolveUniqueTargetPath(targetPath)
      const partPath = path.join(
        path.dirname(finalPath),
        `.wincon-part-${fileId}-${Date.now()}`
      )
      partial = {
        partPath,
        finalPath,
        chunkSize: DEFAULT_CHUNK_SIZE,
        totalSize: expectedSize,
        totalChunks: expectedSize === 0 ? 0 : Math.ceil(expectedSize / DEFAULT_CHUNK_SIZE),
        receivedChunks: new Set<number>(),
        bytesReceived: 0
      }
      this.partials.set(fileId, partial)
    }

    const fh = await fs.promises.open(partial.partPath, fs.existsSync(partial.partPath) ? 'r+' : 'w+')
    let writeQueue: Promise<void> = Promise.resolve()

    const startedAt = Date.now()
    const startingBytes = partial.bytesReceived
    let lastEmitAt = 0
    let doneReceived = false

    return await new Promise<{ savedTo: string; verified: boolean }>((resolve, reject) => {
      let settled = false

      const finish = async (err?: Error) => {
        if (settled) return
        settled = true
        this.receiveSessions.delete(fileId)
        signal?.removeEventListener('abort', onAbort)

        try {
          await writeQueue
        } catch (qErr) {
          if (!err) err = qErr instanceof Error ? qErr : new Error(String(qErr))
        }

        try {
          await fh.close()
        } catch {}

        if (err) {
          reject(err)
          return
        }

        try {
          const finalDestination = await resolveUniqueTargetPath(partial!.finalPath)
          await fs.promises.rename(partial!.partPath, finalDestination)
          this.partials.delete(fileId)
          callbacks.onProgress(partial!.totalSize, partial!.totalSize, 0)
          resolve({ savedTo: finalDestination, verified: true })
        } catch (renameErr) {
          reject(renameErr instanceof Error ? renameErr : new Error(String(renameErr)))
        }
      }

      const onAbort = () => {
        const abortErr = new Error('Download paused or cancelled')
        abortErr.name = 'AbortError'
        void finish(abortErr)
      }

      if (signal?.aborted) {
        onAbort()
        return
      }
      signal?.addEventListener('abort', onAbort, { once: true })

      const tryComplete = () => {
        if (!doneReceived) return
        if (partial!.receivedChunks.size >= partial!.totalChunks) {
          void finish()
        }
      }

      this.receiveSessions.set(fileId, {
        onControl: (msg) => {
          if (msg.type === 'cancel') {
            void finish(new Error(msg.reason || 'Transfer cancelled by peer'))
            return
          }
          if (msg.type === 'start') {
            if (msg.totalSize !== expectedSize) {
              void finish(new Error('Sender offered mismatched file size'))
              return
            }
            if (typeof msg.chunkSize === 'number' && msg.chunkSize > 0) {
              partial!.chunkSize = msg.chunkSize
            }
            if (typeof msg.totalChunks === 'number' && msg.totalChunks >= 0) {
              partial!.totalChunks = msg.totalChunks
            }
            if (partial!.totalSize === 0) {
              doneReceived = true
              tryComplete()
            }
            return
          }
          if (msg.type === 'done') {
            doneReceived = true
            tryComplete()
          }
        },
        onChunk: (frame) => {
          if (settled) return
          if (frame.index < 0 || frame.index >= partial!.totalChunks) {
            void finish(new Error('Received out-of-range chunk index'))
            return
          }

          const computedHash = crypto.hash(frame.data)
          if (!b4a.equals(computedHash, frame.hash)) {
            void finish(new Error(`BLAKE2b integrity check failed on chunk ${frame.index}`))
            return
          }

          const expectedChunkLen =
            frame.index === partial!.totalChunks - 1
              ? partial!.totalSize - frame.index * partial!.chunkSize
              : partial!.chunkSize

          if (frame.data.byteLength !== expectedChunkLen) {
            void finish(new Error(`Chunk ${frame.index} size mismatch`))
            return
          }

          const alreadyHas = partial!.receivedChunks.has(frame.index)
          writeQueue = writeQueue.then(async () => {
            if (settled) return
            const offset = frame.index * partial!.chunkSize
            await fh.write(frame.data, 0, frame.data.byteLength, offset)
            if (!alreadyHas) {
              partial!.receivedChunks.add(frame.index)
              partial!.bytesReceived += frame.data.byteLength
            }
            const now = Date.now()
            if (
              now - lastEmitAt >= 120 ||
              partial!.receivedChunks.size >= partial!.totalChunks
            ) {
              lastEmitAt = now
              const elapsedSec = Math.max(0.05, (now - startedAt) / 1000)
              const deltaBytes = Math.max(0, partial!.bytesReceived - startingBytes)
              const speedBps = Math.round(deltaBytes / elapsedSec)
              callbacks.onProgress(partial!.bytesReceived, partial!.totalSize, speedBps)
            }
            tryComplete()
          })
        }
      })
    })
  }

  destroy(): void {
    if (this.destroyed) return
    this.handleClose()
    try {
      this.channel?.close()
    } catch {}
  }
}
