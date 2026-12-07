import fs from 'node:fs'
import path from 'node:path'
import b4a from 'b4a'
import crypto from 'hypercore-crypto'
import Hyperswarm, { type PeerInfo, type PeerSocket } from 'hyperswarm'
import type {
  AppSettings,
  AppStateSnapshot,
  ConnectedPeer,
  ConnectStage,
  DownloadItemState,
  FileOffer,
  IncomingInvite,
  NearbyLanPeer,
  PairedDevice,
  PairingSnapshot,
  RelayTestResult,
  StagedFileItem,
  StagedTextItem,
  TextOffer,
  ToastNotice,
  TransferOffer,
  TransferRole
} from '../../shared/types.ts'
import {
  isPathSafe,
  isSafeRelativePath,
  isValidHexKey,
  MAX_DISPLAY_NAME_LEN,
  MAX_FILES_PER_TRANSFER,
  MAX_TEXT_LENGTH,
  normalizeHexKey,
  sanitizeFileName,
  toRelativePath
} from '../../shared/validation.ts'
import type { AppStorage, DeviceIdentity } from '../storage/store.ts'
import { PeerControlChannel } from './control-channel.ts'
import { LanDiscovery } from './lan-discovery.ts'
import {
  deriveRendezvousTopic,
  signDeviceAuth,
  topicProof,
  verifyDeviceAuth,
  type PeerControlMessage
} from './protocol.ts'
import { TransferSwarm, type PeerSession } from './swarm.ts'

interface InternalPeerState {
  session: PeerSession
  peerKey: string
  roleInSession: 'sender' | 'receiver'
  challengeNonce: string
  authed: boolean
  sentAuth: boolean
  postAuthSent: boolean
  devicePubkey?: string
  displayName: string
  deviceType: string
  remembered: boolean
  pairVoteSent: boolean
  pairVoteReceived: boolean
  filesDone: number
  activeDownload?: {
    fileId: string
    fileName: string
    bytesTransferred: number
    totalBytes: number
  }
}

interface StagedInternalFile extends StagedFileItem {
  localPath: string
}

interface RendezvousPeerConn {
  socket: PeerSocket
  control: PeerControlChannel
  handshakeHash: Uint8Array | null
  verifiedPubkey: string | null
}

async function walkDiskPath(
  inputPath: string,
  rootBase?: string
): Promise<Array<{ localPath: string; name: string; relativePath: string; size: number }>> {
  const resolved = path.resolve(inputPath)
  const stat = await fs.promises.stat(resolved)
  if (stat.isFile()) {
    const name = path.basename(resolved)
    const rel = rootBase ? toRelativePath(path.relative(rootBase, resolved)) : name
    return [{ localPath: resolved, name, relativePath: rel || name, size: stat.size }]
  }
  if (!stat.isDirectory()) return []
  const base = rootBase ?? path.dirname(resolved)
  const entries = await fs.promises.readdir(resolved, { withFileTypes: true })
  const out: Array<{ localPath: string; name: string; relativePath: string; size: number }> = []
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue
    const full = path.join(resolved, entry.name)
    if (entry.isDirectory()) {
      out.push(...(await walkDiskPath(full, base)))
    } else if (entry.isFile()) {
      const fStat = await fs.promises.stat(full)
      const rel = toRelativePath(path.relative(base, full))
      out.push({ localPath: full, name: entry.name, relativePath: rel || entry.name, size: fStat.size })
    }
    if (out.length >= MAX_FILES_PER_TRANSFER) break
  }
  return out
}

export class TransferOrchestrator {
  private readonly storage: AppStorage
  private readonly identity: DeviceIdentity
  private settings: AppSettings
  private readonly port: number
  private lanUrls: string[] = []
  private readonly onSnapshot: (snap: AppStateSnapshot) => void
  private readonly bootstrap?: Array<{ host: string; port: number }>

  private readonly transferSwarm: TransferSwarm
  private pairingSwarm: Hyperswarm | null = null
  private rendezvousSwarm: Hyperswarm | null = null
  private readonly lanDiscovery: LanDiscovery

  private role: TransferRole = null
  private topicHex: string | null = null
  private shareToken: string | null = null
  private transferId: string | null = null
  private connectStage: ConnectStage = 'idle'
  private connectError: string | null = null
  private senderEnded = false

  private stagedFiles: StagedInternalFile[] = []
  private stagedTexts: StagedTextItem[] = []
  private readonly sourcePaths = new Map<string, string>()

  private readonly peers = new Map<string, InternalPeerState>()
  private incomingOffers: TransferOffer[] = []
  private readonly offerSenderPeerKey = new Map<string, string>()
  private downloads: Record<string, DownloadItemState> = {}
  private readonly downloadAborts = new Map<string, AbortController>()

  private pairing: PairingSnapshot = {
    mode: 'idle',
    topicHex: null,
    status: 'idle',
    error: null,
    pairedWith: null
  }
  private pairingDiscovery: Uint8Array | null = null

  private pairedDevices: PairedDevice[] = []
  private readonly rendezvousTopics = new Map<string, Uint8Array>()
  private readonly onlinePairedSockets = new Map<string, RendezvousPeerConn>()
  private nearbyPeers: NearbyLanPeer[] = []
  private incomingInvites: IncomingInvite[] = []

  private toast: ToastNotice | null = null
  private toastSeq = 0
  private initialized = false
  private destroyed = false

  constructor(opts: {
    storage: AppStorage
    port: number
    lanUrls: string[]
    onSnapshot: (snap: AppStateSnapshot) => void
    bootstrap?: Array<{ host: string; port: number }>
    disableLanDiscovery?: boolean
  }) {
    this.storage = opts.storage
    this.port = opts.port
    this.lanUrls = opts.lanUrls
    this.onSnapshot = opts.onSnapshot
    this.bootstrap = opts.bootstrap

    this.identity = this.storage.loadOrCreateIdentity()
    this.settings = this.storage.loadSettings(this.identity.displayName)
    this.pairedDevices = this.storage.loadPairedDevices()

    this.transferSwarm = new TransferSwarm(
      {
        onPeerConnected: (session) => this.handlePeerConnected(session),
        onPeerDisconnected: (peerKey) => this.handlePeerDisconnected(peerKey),
        onControlMessage: (msg, session) => this.handleControlMessage(msg, session),
        onStageChange: (stage) => {
          if (this.role === 'receiver' && this.connectStage !== 'connected') {
            this.connectStage = stage
            this.emit()
          }
        }
      },
      { drive: true, bootstrap: this.bootstrap }
    )
    this.transferSwarm.setRelay(this.settings.relayMode, this.settings.customRelayCode)

    this.lanDiscovery = new LanDiscovery({
      instanceId: `${process.pid}-${this.identity.publicKeyHex.slice(0, 12)}`,
      devicePubkey: this.identity.publicKeyHex,
      displayName: this.settings.displayName,
      port: this.port,
      enabled: !opts.disableLanDiscovery && this.settings.lanDiscoveryEnabled,
      onChange: (peers) => {
        this.nearbyPeers = peers
        this.emit()
      }
    })
  }

  async init(): Promise<void> {
    this.initialized = true
    this.lanDiscovery.start()
    await this.syncRendezvousSwarm()
    this.emit()
  }

  setLanUrls(urls: string[]): void {
    this.lanUrls = urls
    this.emit()
  }

  private pushToast(kind: ToastNotice['kind'], message: string): void {
    this.toast = { id: ++this.toastSeq, kind, message }
    this.emit()
  }

  clearToast(): void {
    this.toast = null
    this.emit()
  }

  getSnapshot(): AppStateSnapshot {
    const peerList: ConnectedPeer[] = Array.from(this.peers.values()).map((p) => ({
      peerKey: p.peerKey,
      devicePubkey: p.devicePubkey,
      displayName: p.displayName,
      deviceType: p.deviceType,
      connectionType: p.session.connectionType,
      authed: p.authed,
      remembered: p.remembered,
      pairVoteSent: p.pairVoteSent,
      pairVoteReceived: p.pairVoteReceived,
      filesDone: p.filesDone,
      activeDownload: p.activeDownload
    }))

    const onlineSet = new Set<string>(this.onlinePairedSockets.keys())
    const pairedWithStatus: PairedDevice[] = this.pairedDevices.map((d) => ({
      ...d,
      online: onlineSet.has(d.publicKey)
    }))

    return {
      appName: 'WinCON',
      version: '1.0.0',
      identity: {
        publicKey: this.identity.publicKeyHex,
        displayName: this.settings.displayName,
        deviceType: 'desktop'
      },
      settings: this.settings,
      lanUrls: this.lanUrls,
      port: this.port,
      session: {
        role: this.role,
        topicHex: this.topicHex,
        shareToken: this.shareToken,
        transferId: this.transferId,
        connectStage: this.connectStage,
        connectError: this.connectError,
        stagedFiles: this.stagedFiles.map((f) => ({
          id: f.id,
          name: f.name,
          relativePath: f.relativePath,
          size: f.size,
          source: f.source
        })),
        stagedTexts: [...this.stagedTexts],
        peers: peerList,
        incomingOffers: [...this.incomingOffers],
        downloads: { ...this.downloads },
        senderEnded: this.senderEnded
      },
      pairing: { ...this.pairing },
      pairedDevices: pairedWithStatus,
      nearbyPeers: [...this.nearbyPeers],
      incomingInvites: [...this.incomingInvites],
      toast: this.toast
    }
  }

  private emit(): void {
    if (!this.destroyed) {
      this.onSnapshot(this.getSnapshot())
    }
  }

  // ---------- STAGING (SEND) ----------

  async stageUploadedFiles(
    uploads: Array<{ tempPath: string; name: string; relativePath: string; size: number }>
  ): Promise<void> {
    if (this.stagedFiles.length + uploads.length > MAX_FILES_PER_TRANSFER) {
      throw new Error(`Maximum ${MAX_FILES_PER_TRANSFER} files per transfer`)
    }
    for (const item of uploads) {
      const safeName = sanitizeFileName(item.name)
      const safeRel = toRelativePath(item.relativePath || safeName)
      const id = b4a.toString(crypto.randomBytes(12), 'hex')
      const staged: StagedInternalFile = {
        id,
        name: safeName,
        relativePath: isSafeRelativePath(safeRel) ? safeRel : safeName,
        size: Math.max(0, item.size),
        source: 'upload',
        localPath: item.tempPath
      }
      this.stagedFiles.push(staged)
      this.sourcePaths.set(id, item.tempPath)
    }
    if (this.role === 'sender' && this.topicHex) {
      this.broadcastOffersToPeers()
    }
    this.emit()
  }

  async stageDiskPaths(paths: string[]): Promise<void> {
    const collected: Array<{ localPath: string; name: string; relativePath: string; size: number }> = []
    for (const p of paths) {
      if (!isPathSafe(p)) throw new Error(`Invalid path: ${p}`)
      const walked = await walkDiskPath(p)
      collected.push(...walked)
    }
    if (this.stagedFiles.length + collected.length > MAX_FILES_PER_TRANSFER) {
      throw new Error(`Maximum ${MAX_FILES_PER_TRANSFER} files per transfer`)
    }
    for (const item of collected) {
      const id = b4a.toString(crypto.randomBytes(12), 'hex')
      const staged: StagedInternalFile = {
        id,
        name: sanitizeFileName(item.name),
        relativePath: isSafeRelativePath(item.relativePath) ? item.relativePath : sanitizeFileName(item.name),
        size: item.size,
        source: 'disk',
        localPath: item.localPath
      }
      this.stagedFiles.push(staged)
      this.sourcePaths.set(id, item.localPath)
    }
    if (this.role === 'sender' && this.topicHex) {
      this.broadcastOffersToPeers()
    }
    this.emit()
  }

  removeStagedFile(fileId: string): void {
    const idx = this.stagedFiles.findIndex((f) => f.id === fileId)
    if (idx === -1) return
    const [removed] = this.stagedFiles.splice(idx, 1)
    this.sourcePaths.delete(fileId)
    if (removed && removed.source === 'upload') {
      fs.promises.rm(removed.localPath, { force: true }).catch(() => {})
    }
    if (this.role === 'sender' && this.topicHex) {
      this.broadcastOffersToPeers()
    }
    this.emit()
  }

  addTextSnippet(content: string): void {
    const trimmed = content.trim()
    if (!trimmed) return
    if (trimmed.length > MAX_TEXT_LENGTH) {
      throw new Error(`Text snippet cannot exceed ${MAX_TEXT_LENGTH} characters`)
    }
    this.stagedTexts.push({
      id: b4a.toString(crypto.randomBytes(12), 'hex'),
      content: trimmed,
      createdAt: Date.now()
    })
    if (this.role === 'sender' && this.topicHex) {
      this.broadcastOffersToPeers()
    }
    this.emit()
  }

  removeTextSnippet(textId: string): void {
    this.stagedTexts = this.stagedTexts.filter((t) => t.id !== textId)
    if (this.role === 'sender' && this.topicHex) {
      this.broadcastOffersToPeers()
    }
    this.emit()
  }

  private buildCurrentOffers(): { transferId: string; offers: TransferOffer[]; totalBytes: number } {
    const transferId = this.transferId || b4a.toString(crypto.randomBytes(16), 'hex')
    this.transferId = transferId
    let totalBytes = 0
    const offers: TransferOffer[] = []

    for (const f of this.stagedFiles) {
      totalBytes += f.size
      offers.push({
        id: f.id,
        transferId,
        kind: 'file',
        name: f.name,
        path: `/${f.relativePath}`,
        size: f.size
      })
    }
    for (const t of this.stagedTexts) {
      offers.push({
        id: t.id,
        transferId,
        kind: 'text',
        content: t.content
      })
    }
    return { transferId, offers, totalBytes }
  }

  private sendOffersToPeer(peer: InternalPeerState): void {
    if (!peer.authed || this.role !== 'sender') return
    const { transferId, offers, totalBytes } = this.buildCurrentOffers()
    const fileCount = offers.filter((o) => o.kind === 'file').length
    peer.session.controlChannel.send({
      type: 'transfer-start',
      transferId,
      totalFiles: fileCount,
      totalBytes
    })
    peer.session.controlChannel.send({
      type: 'transfer-ready',
      transferId,
      files: offers
    })
  }

  private broadcastOffersToPeers(): void {
    for (const peer of this.peers.values()) {
      this.sendOffersToPeer(peer)
    }
  }

  // ---------- SESSION LIFECYCLE ----------

  async startSendSession(): Promise<string> {
    if (this.stagedFiles.length === 0 && this.stagedTexts.length === 0) {
      throw new Error('Add at least one file or text snippet before sharing')
    }
    if (this.role === 'receiver') {
      await this.endSession()
    }
    if (!this.topicHex) {
      this.topicHex = b4a.toString(crypto.randomBytes(32), 'hex')
    }
    if (!this.shareToken) {
      this.shareToken = b4a.toString(crypto.randomBytes(16), 'hex')
    }
    if (!this.transferId) {
      this.transferId = b4a.toString(crypto.randomBytes(16), 'hex')
    }
    this.role = 'sender'
    this.senderEnded = false
    this.connectError = null
    this.connectStage = 'connected'
    this.emit()

    await this.transferSwarm.host(this.topicHex)
    return this.topicHex
  }

  async joinSession(rawCode: string): Promise<void> {
    const code = normalizeHexKey(rawCode)
    if (!isValidHexKey(code)) {
      throw new Error('Enter a valid 64-character hex connection code')
    }

    await this.endSession()

    this.role = 'receiver'
    this.topicHex = code
    this.connectStage = 'searching'
    this.connectError = null
    this.senderEnded = false
    this.incomingOffers = []
    this.downloads = {}
    this.emit()

    try {
      await this.transferSwarm.join(code)
    } catch (err) {
      this.connectStage = 'failed'
      this.connectError = err instanceof Error ? err.message : 'Failed to join session'
      this.emit()
      throw err
    }
  }

  async endSession(): Promise<void> {
    for (const ac of this.downloadAborts.values()) {
      ac.abort()
    }
    this.downloadAborts.clear()

    if (this.role === 'sender') {
      for (const p of this.peers.values()) {
        try {
          p.session.controlChannel.send({ type: 'session-end' })
        } catch {}
      }
      await new Promise((r) => setTimeout(r, 120))
    }

    await this.transferSwarm.leaveCurrent()
    this.peers.clear()
    this.offerSenderPeerKey.clear()

    const uploaded = this.stagedFiles.filter((f) => f.source === 'upload')
    this.stagedFiles = []
    this.stagedTexts = []
    this.sourcePaths.clear()
    for (const item of uploaded) {
      fs.promises.rm(item.localPath, { force: true }).catch(() => {})
    }

    this.role = null
    this.topicHex = null
    this.shareToken = null
    this.transferId = null
    this.connectStage = 'idle'
    this.connectError = null
    this.incomingOffers = []
    this.downloads = {}
    this.senderEnded = false
    this.emit()
  }

  // ---------- P2P CONNECTION & PROTOCOL HANDLING ----------

  private handlePeerConnected(session: PeerSession): void {
    if (!this.role || !this.topicHex) {
      try {
        session.socket.destroy()
      } catch {}
      return
    }

    const nonce = b4a.toString(crypto.randomBytes(32), 'hex')
    const peer: InternalPeerState = {
      session,
      peerKey: session.peerKey,
      roleInSession: this.role === 'sender' ? 'receiver' : 'sender',
      challengeNonce: nonce,
      authed: false,
      sentAuth: false,
      postAuthSent: false,
      displayName: `Peer ${session.peerKey.slice(0, 6)}`,
      deviceType: 'desktop',
      remembered: false,
      pairVoteSent: false,
      pairVoteReceived: false,
      filesDone: 0
    }

    this.peers.set(session.peerKey, peer)
    if (this.role === 'receiver' && this.connectStage !== 'connected') {
      this.connectStage = 'handshaking'
    }
    session.controlChannel.send({ type: 'challenge', nonce })
    this.emit()
  }

  private handlePeerDisconnected(peerKey: string): void {
    const existed = this.peers.delete(peerKey)
    if (!existed) return

    if (this.role === 'receiver' && this.peers.size === 0 && !this.senderEnded) {
      this.connectStage = 'searching'
    }
    this.emit()
  }

  private finishMutualAuth(peer: InternalPeerState): void {
    if (peer.postAuthSent || !peer.authed || !peer.sentAuth || !peer.session.handshakeHash) {
      return
    }
    peer.postAuthSent = true
    const sig = signDeviceAuth(peer.session.handshakeHash, this.identity.secretKey)
    peer.session.controlChannel.send({
      type: 'pairing-info',
      devicePubkey: this.identity.publicKeyHex,
      displayName: this.settings.displayName,
      deviceType: 'desktop',
      signature: sig
    })

    if (this.role === 'sender') {
      this.sendOffersToPeer(peer)
    }
  }

  private handleControlMessage(msg: PeerControlMessage, session: PeerSession): void {
    const peer = this.peers.get(session.peerKey)
    if (!peer) return

    if (msg.type === 'challenge') {
      if (!this.topicHex || !session.handshakeHash || !this.role) {
        session.socket.destroy()
        return
      }
      const proof = topicProof(this.topicHex, msg.nonce, session.handshakeHash, this.role)
      session.controlChannel.send({ type: 'auth', proof })
      peer.sentAuth = true
      this.finishMutualAuth(peer)
      this.emit()
      return
    }

    if (msg.type === 'auth') {
      if (!this.topicHex || !session.handshakeHash || !this.role) {
        session.socket.destroy()
        return
      }
      const expectedRole = this.role === 'sender' ? 'receiver' : 'sender'
      const expected = topicProof(
        this.topicHex,
        peer.challengeNonce,
        session.handshakeHash,
        expectedRole
      )
      if (msg.proof !== expected) {
        session.socket.destroy()
        return
      }
      peer.authed = true
      if (this.role === 'receiver') {
        this.connectStage = 'connected'
      }
      this.finishMutualAuth(peer)
      this.emit()
      return
    }

    if (!peer.authed) {
      // Ignore pre-auth messages
      return
    }

    switch (msg.type) {
      case 'pairing-info': {
        if (
          session.handshakeHash &&
          verifyDeviceAuth(session.handshakeHash, msg.signature, msg.devicePubkey)
        ) {
          peer.devicePubkey = msg.devicePubkey
          peer.displayName = msg.displayName
          peer.deviceType = msg.deviceType
          const paired = this.pairedDevices.find((d) => d.publicKey === msg.devicePubkey)
          if (paired) {
            peer.remembered = true
            paired.displayName = msg.displayName
            paired.lastSeenAt = Date.now()
            this.storage.savePairedDevices(this.pairedDevices).catch(() => {})
          }
          this.emit()
        }
        break
      }

      case 'remember-vote': {
        if (msg.vote === 'remember') {
          peer.pairVoteReceived = true
          if (peer.pairVoteSent && peer.devicePubkey) {
            void this.savePairedPeer({
              publicKey: peer.devicePubkey,
              displayName: peer.displayName,
              deviceType: peer.deviceType
            })
            peer.remembered = true
            this.pushToast('success', `Paired with ${peer.displayName}`)
          }
          this.emit()
        }
        break
      }

      case 'transfer-start': {
        if (this.role === 'receiver') {
          this.transferId = msg.transferId
          this.emit()
        }
        break
      }

      case 'transfer-ready': {
        if (this.role !== 'receiver') break
        this.transferId = msg.transferId
        this.incomingOffers = msg.files
        for (const offer of msg.files) {
          this.offerSenderPeerKey.set(offer.id, peer.peerKey)
          if (offer.kind === 'file' && !this.downloads[offer.id]) {
            this.downloads[offer.id] = {
              fileId: offer.id,
              fileName: offer.name,
              relativePath: toRelativePath(offer.path),
              totalBytes: offer.size,
              bytesTransferred: 0,
              speedBps: 0,
              status: 'ready'
            }
          }
        }
        this.emit()
        break
      }

      case 'download-request': {
        if (this.role !== 'sender' || !session.drive) break
        const localPath = this.sourcePaths.get(msg.fileId) ?? null
        void session.drive.serveFile(
          msg.fileId,
          localPath,
          msg.totalBytes,
          msg.startChunk ?? 0
        )
        break
      }

      case 'download-progress': {
        if (this.role !== 'sender') break
        peer.activeDownload = {
          fileId: msg.fileId,
          fileName: msg.fileName,
          bytesTransferred: msg.bytesTransferred,
          totalBytes: msg.totalBytes
        }
        this.emit()
        break
      }

      case 'download-complete': {
        if (this.role !== 'sender') break
        peer.filesDone += 1
        if (peer.activeDownload?.fileId === msg.fileId) {
          peer.activeDownload = undefined
        }
        this.emit()
        break
      }

      case 'download-failed': {
        if (this.role !== 'sender') break
        if (peer.activeDownload?.fileId === msg.fileId) {
          peer.activeDownload = undefined
        }
        this.emit()
        break
      }

      case 'session-end': {
        if (this.role === 'receiver') {
          this.senderEnded = true
          this.connectStage = 'idle'
          this.emit()
        }
        break
      }
    }
  }

  // ---------- DOWNLOADS (RECEIVER) ----------

  async downloadFile(fileId: string): Promise<void> {
    const offer = this.incomingOffers.find(
      (o): o is FileOffer => o.kind === 'file' && o.id === fileId
    )
    if (!offer) throw new Error('File offer not found')

    const senderKey = this.offerSenderPeerKey.get(fileId)
    const peer = senderKey ? this.peers.get(senderKey) : Array.from(this.peers.values())[0]
    if (!peer || !peer.session.drive) {
      throw new Error('Sender is not connected')
    }

    if (this.downloadAborts.has(fileId)) return

    const rel = toRelativePath(offer.path) || sanitizeFileName(offer.name)
    const safeRel = isSafeRelativePath(rel) ? rel : sanitizeFileName(offer.name)
    const targetPath = path.join(this.settings.downloadDir, safeRel)
    if (!isPathSafe(targetPath)) {
      throw new Error('Invalid destination path')
    }

    const ac = new AbortController()
    this.downloadAborts.set(fileId, ac)

    const current = this.downloads[fileId]
    this.downloads[fileId] = {
      fileId,
      fileName: offer.name,
      relativePath: safeRel,
      totalBytes: offer.size,
      bytesTransferred: current?.bytesTransferred ?? 0,
      speedBps: 0,
      status: 'downloading',
      error: undefined
    }
    this.emit()

    const startChunk = peer.session.drive.getResumeChunkIndex(fileId)

    const recvPromise = peer.session.drive.receiveFile(
      fileId,
      targetPath,
      offer.size,
      {
        onProgress: (bytesTransferred, totalBytes, speedBps) => {
          const item = this.downloads[fileId]
          if (item) {
            item.bytesTransferred = bytesTransferred
            item.speedBps = speedBps
            this.emit()
          }
          peer.session.controlChannel.send({
            type: 'download-progress',
            transferId: offer.transferId,
            fileId,
            fileName: offer.name,
            bytesTransferred,
            totalBytes
          })
        }
      },
      ac.signal
    )

    peer.session.controlChannel.send({
      type: 'download-request',
      transferId: offer.transferId,
      fileId,
      fileName: offer.name,
      path: offer.path,
      totalBytes: offer.size,
      startChunk
    })

    try {
      const result = await recvPromise
      this.downloads[fileId] = {
        ...this.downloads[fileId]!,
        bytesTransferred: offer.size,
        speedBps: 0,
        status: 'completed',
        savedTo: result.savedTo,
        verified: result.verified,
        error: undefined
      }
      peer.session.controlChannel.send({
        type: 'download-complete',
        transferId: offer.transferId,
        fileId,
        fileName: offer.name
      })
    } catch (err) {
      const paused = err instanceof Error && err.name === 'AbortError'
      const prev = this.downloads[fileId]!
      this.downloads[fileId] = {
        ...prev,
        speedBps: 0,
        status: paused ? 'paused' : 'failed',
        error: paused ? undefined : err instanceof Error ? err.message : String(err)
      }
      peer.session.controlChannel.send({
        type: 'download-failed',
        transferId: offer.transferId,
        fileId,
        fileName: offer.name,
        message: paused ? 'Paused' : err instanceof Error ? err.message : 'Download failed',
        paused
      })
    } finally {
      this.downloadAborts.delete(fileId)
      this.emit()
    }
  }

  async downloadAll(): Promise<void> {
    const fileOffers = this.incomingOffers.filter((o): o is FileOffer => o.kind === 'file')
    for (const f of fileOffers) {
      const st = this.downloads[f.id]?.status
      if (st === 'completed' || st === 'downloading') continue
      await this.downloadFile(f.id)
    }
  }

  pauseDownload(fileId: string): void {
    const ac = this.downloadAborts.get(fileId)
    if (ac) {
      ac.abort()
    }
  }

  // ---------- IN-SESSION & DEDICATED PAIRING ----------

  voteRememberPeer(peerKey: string): void {
    const peer = this.peers.get(peerKey)
    if (!peer || !peer.authed || !this.transferId) return
    peer.pairVoteSent = true
    peer.session.controlChannel.send({
      type: 'remember-vote',
      transferId: this.transferId,
      vote: 'remember'
    })
    if (peer.pairVoteReceived && peer.devicePubkey) {
      void this.savePairedPeer({
        publicKey: peer.devicePubkey,
        displayName: peer.displayName,
        deviceType: peer.deviceType
      })
      peer.remembered = true
      this.pushToast('success', `Paired with ${peer.displayName}`)
    }
    this.emit()
  }

  private async ensurePairingSwarm(): Promise<Hyperswarm> {
    if (this.pairingSwarm) return this.pairingSwarm
    const swarm = new Hyperswarm({
      ...(this.bootstrap ? { bootstrap: this.bootstrap } : {})
    })
    this.pairingSwarm = swarm

    swarm.on('connection', (socket: PeerSocket) => {
      const hh = (socket as unknown as { handshakeHash?: Uint8Array }).handshakeHash ?? null
      const channel = PeerControlChannel.create(socket, (msg) => {
        if (msg.type === 'pairing-info' && hh) {
          if (!verifyDeviceAuth(hh, msg.signature, msg.devicePubkey)) {
            socket.destroy()
            return
          }
          if (msg.devicePubkey === this.identity.publicKeyHex) {
            socket.destroy()
            return
          }
          void this.savePairedPeer({
            publicKey: msg.devicePubkey,
            displayName: msg.displayName,
            deviceType: msg.deviceType
          })
          this.pairing = {
            ...this.pairing,
            status: 'paired',
            error: null,
            pairedWith: {
              publicKey: msg.devicePubkey,
              displayName: msg.displayName
            }
          }
          this.pushToast('success', `Paired with ${msg.displayName}`)
          this.emit()
          setTimeout(() => {
            try {
              socket.destroy()
            } catch {}
          }, 300)
        }
      })
      if (!channel || !hh) {
        socket.destroy()
        return
      }
      channel.send({
        type: 'pairing-info',
        devicePubkey: this.identity.publicKeyHex,
        displayName: this.settings.displayName,
        deviceType: 'desktop',
        signature: signDeviceAuth(hh, this.identity.secretKey)
      })
    })

    await swarm.dht.ready()
    return swarm
  }

  async hostPairing(): Promise<string> {
    await this.stopPairing()
    const topicHex = b4a.toString(crypto.randomBytes(32), 'hex')
    const discovery = crypto.discoveryKey(b4a.from(topicHex, 'hex'))
    this.pairingDiscovery = discovery
    this.pairing = {
      mode: 'hosting',
      topicHex,
      status: 'waiting',
      error: null,
      pairedWith: null
    }
    this.emit()

    const swarm = await this.ensurePairingSwarm()
    const disc = swarm.join(discovery, { server: true, client: false })
    await disc.flushed()
    return topicHex
  }

  async joinPairing(rawCode: string): Promise<void> {
    const code = normalizeHexKey(rawCode)
    if (!isValidHexKey(code)) {
      throw new Error('Enter a valid 64-character pairing code')
    }
    await this.stopPairing()
    const discovery = crypto.discoveryKey(b4a.from(code, 'hex'))
    this.pairingDiscovery = discovery
    this.pairing = {
      mode: 'joining',
      topicHex: code,
      status: 'connecting',
      error: null,
      pairedWith: null
    }
    this.emit()

    const swarm = await this.ensurePairingSwarm()
    const disc = swarm.join(discovery, { server: false, client: true })
    await disc.flushed()
  }

  async stopPairing(): Promise<void> {
    if (this.pairingSwarm && this.pairingDiscovery) {
      try {
        await this.pairingSwarm.leave(this.pairingDiscovery)
      } catch {}
    }
    this.pairingDiscovery = null
    this.pairing = {
      mode: 'idle',
      topicHex: null,
      status: 'idle',
      error: null,
      pairedWith: null
    }
    this.emit()
  }

  private async savePairedPeer(peer: {
    publicKey: string
    displayName: string
    deviceType: string
  }): Promise<void> {
    const now = Date.now()
    const existing = this.pairedDevices.find((d) => d.publicKey === peer.publicKey)
    if (existing) {
      existing.displayName = peer.displayName
      existing.deviceType = peer.deviceType
      existing.lastSeenAt = now
    } else {
      this.pairedDevices.push({
        publicKey: peer.publicKey,
        displayName: peer.displayName,
        deviceType: peer.deviceType,
        pairedAt: now,
        lastSeenAt: now
      })
    }
    await this.storage.savePairedDevices(this.pairedDevices)
    await this.syncRendezvousSwarm()
    this.emit()
  }

  async renamePairedDevice(publicKey: string, displayName: string): Promise<void> {
    const clean = displayName.trim().slice(0, MAX_DISPLAY_NAME_LEN)
    if (!clean) throw new Error('Device name cannot be empty')
    const dev = this.pairedDevices.find((d) => d.publicKey === publicKey)
    if (!dev) throw new Error('Device not found')
    dev.displayName = clean
    await this.storage.savePairedDevices(this.pairedDevices)
    this.emit()
  }

  async removePairedDevice(publicKey: string): Promise<void> {
    this.pairedDevices = this.pairedDevices.filter((d) => d.publicKey !== publicKey)
    const conn = this.onlinePairedSockets.get(publicKey)
    if (conn) {
      this.onlinePairedSockets.delete(publicKey)
      try {
        conn.socket.destroy()
      } catch {}
    }
    await this.storage.savePairedDevices(this.pairedDevices)
    await this.syncRendezvousSwarm()
    this.emit()
  }

  // ---------- RENDEZVOUS (TRUSTED DEVICE INVITES & ONLINE STATUS) ----------

  private async syncRendezvousSwarm(): Promise<void> {
    if (this.destroyed) return
    if (this.pairedDevices.length === 0) {
      if (this.rendezvousSwarm) {
        const s = this.rendezvousSwarm
        this.rendezvousSwarm = null
        this.rendezvousTopics.clear()
        this.onlinePairedSockets.clear()
        await s.destroy().catch(() => {})
      }
      return
    }

    if (!this.rendezvousSwarm) {
      const swarm = new Hyperswarm({
        ...(this.bootstrap ? { bootstrap: this.bootstrap } : {})
      })
      this.rendezvousSwarm = swarm
      swarm.on('connection', (socket: PeerSocket) => this.handleRendezvousConn(socket))
      await swarm.dht.ready()
    }

    const desired = new Set(this.pairedDevices.map((d) => d.publicKey))
    for (const [pub, disc] of this.rendezvousTopics) {
      if (!desired.has(pub)) {
        this.rendezvousTopics.delete(pub)
        await this.rendezvousSwarm.leave(disc).catch(() => {})
      }
    }

    for (const dev of this.pairedDevices) {
      if (this.rendezvousTopics.has(dev.publicKey)) continue
      const topic = deriveRendezvousTopic(this.identity.publicKey, b4a.from(dev.publicKey, 'hex'))
      const disc = crypto.discoveryKey(topic)
      this.rendezvousTopics.set(dev.publicKey, disc)
      this.rendezvousSwarm.join(disc, { server: true, client: true })
    }
  }

  private handleRendezvousConn(socket: PeerSocket): void {
    const hh = (socket as unknown as { handshakeHash?: Uint8Array }).handshakeHash ?? null
    if (!hh) {
      socket.destroy()
      return
    }

    let connState: RendezvousPeerConn | null = null
    const control = PeerControlChannel.create(socket, (msg) => {
      if (!connState) return
      if (msg.type === 'pairing-info') {
        if (!verifyDeviceAuth(hh, msg.signature, msg.devicePubkey)) {
          socket.destroy()
          return
        }
        const isKnown = this.pairedDevices.some((d) => d.publicKey === msg.devicePubkey)
        if (!isKnown) {
          socket.destroy()
          return
        }
        connState.verifiedPubkey = msg.devicePubkey
        this.onlinePairedSockets.set(msg.devicePubkey, connState)
        this.emit()
        return
      }

      if (!connState.verifiedPubkey) return

      if (msg.type === 'invite') {
        const senderPubkey = connState.verifiedPubkey
        if (this.settings.autoAcceptFromPaired) {
          this.pushToast('info', `Auto-accepting transfer from ${msg.displayName}`)
          void this.acceptInviteTopic(msg.topic, true)
          return
        }
        this.incomingInvites = [
          ...this.incomingInvites.filter((i) => i.topic !== msg.topic),
          {
            id: b4a.toString(crypto.randomBytes(8), 'hex'),
            fromPubkey: senderPubkey,
            fromName: msg.displayName,
            topic: msg.topic,
            fileCount: msg.fileCount,
            textCount: msg.textCount,
            totalSize: msg.totalSize,
            receivedAt: Date.now()
          }
        ]
        this.emit()
      } else if (msg.type === 'invite-response') {
        this.pushToast('info', 'Paired device declined your transfer invite')
      }
    })

    if (!control) {
      socket.destroy()
      return
    }

    connState = {
      socket,
      control,
      handshakeHash: hh,
      verifiedPubkey: null
    }

    control.send({
      type: 'pairing-info',
      devicePubkey: this.identity.publicKeyHex,
      displayName: this.settings.displayName,
      deviceType: 'desktop',
      signature: signDeviceAuth(hh, this.identity.secretKey)
    })

    const cleanup = () => {
      if (connState?.verifiedPubkey) {
        if (this.onlinePairedSockets.get(connState.verifiedPubkey) === connState) {
          this.onlinePairedSockets.delete(connState.verifiedPubkey)
          this.emit()
        }
      }
    }
    socket.on('close', cleanup)
    socket.on('error', cleanup)
  }

  async invitePairedDevice(targetPubkey: string): Promise<void> {
    const conn = this.onlinePairedSockets.get(targetPubkey)
    if (!conn) {
      throw new Error('Paired device appears offline — open WinCON on that device first')
    }
    const topic = await this.startSendSession()
    const fileCount = this.stagedFiles.length
    const textCount = this.stagedTexts.length
    const totalSize = this.stagedFiles.reduce((acc, f) => acc + f.size, 0)
    conn.control.send({
      type: 'invite',
      displayName: this.settings.displayName,
      deviceType: 'desktop',
      topic,
      fileCount,
      textCount,
      totalSize
    })
    this.pushToast('success', 'Invite sent to paired device')
  }

  async respondToInvite(inviteId: string, accept: boolean): Promise<void> {
    const inv = this.incomingInvites.find((i) => i.id === inviteId)
    this.incomingInvites = this.incomingInvites.filter((i) => i.id !== inviteId)
    this.emit()
    if (!inv) return

    if (!accept) {
      const conn = this.onlinePairedSockets.get(inv.fromPubkey)
      conn?.control.send({
        type: 'invite-response',
        topic: inv.topic,
        response: 'declined'
      })
      return
    }

    await this.acceptInviteTopic(inv.topic, false)
  }

  private async acceptInviteTopic(topicHex: string, autoDownload: boolean): Promise<void> {
    await this.joinSession(topicHex)
    if (!autoDownload) return

    // Wait briefly for offers to arrive, then trigger downloadAll
    const waitStart = Date.now()
    while (Date.now() - waitStart < 15000 && !this.destroyed) {
      if (this.role !== 'receiver' || this.topicHex !== topicHex) return
      if (this.incomingOffers.some((o) => o.kind === 'file')) {
        await this.downloadAll()
        return
      }
      await new Promise((r) => setTimeout(r, 250))
    }
  }

  // ---------- SETTINGS & RELAY ----------

  async updateSettings(partial: Partial<AppSettings>): Promise<AppSettings> {
    const next: AppSettings = { ...this.settings }

    if (typeof partial.displayName === 'string' && partial.displayName.trim()) {
      next.displayName = partial.displayName.trim().slice(0, MAX_DISPLAY_NAME_LEN)
      await this.storage.updateIdentityDisplayName(next.displayName)
      this.lanDiscovery.setDisplayName(next.displayName)
    }
    if (typeof partial.downloadDir === 'string' && isPathSafe(partial.downloadDir)) {
      next.downloadDir = path.resolve(partial.downloadDir)
    }
    if (typeof partial.autoAcceptFromPaired === 'boolean') {
      next.autoAcceptFromPaired = partial.autoAcceptFromPaired
    }
    if (partial.theme === 'light' || partial.theme === 'dark' || partial.theme === 'system') {
      next.theme = partial.theme
    }
    if (partial.relayMode === 'direct' || partial.relayMode === 'custom') {
      next.relayMode = partial.relayMode
    }
    if (typeof partial.customRelayCode === 'string') {
      next.customRelayCode = partial.customRelayCode.trim()
    }
    if (typeof partial.lanDiscoveryEnabled === 'boolean') {
      next.lanDiscoveryEnabled = partial.lanDiscoveryEnabled
      this.lanDiscovery.setEnabled(next.lanDiscoveryEnabled)
    }

    this.settings = next
    this.transferSwarm.setRelay(next.relayMode, next.customRelayCode)
    await this.storage.saveSettings(next)
    this.emit()
    return next
  }

  async testRelay(relayCode: string): Promise<RelayTestResult> {
    return TransferSwarm.testRelay(relayCode, this.bootstrap)
  }

  // ---------- HTTP SHARE LINK SUPPORT (GUEST BROWSER RECIPIENTS) ----------

  getWebShareInfo(token: string): {
    files: Array<{ id: string; name: string; relativePath: string; size: number }>
    texts: StagedTextItem[]
    senderName: string
    topicHex: string
  } | null {
    if (this.role !== 'sender' || !this.shareToken || this.shareToken !== token || !this.topicHex) {
      return null
    }
    return {
      files: this.stagedFiles.map((f) => ({
        id: f.id,
        name: f.name,
        relativePath: f.relativePath,
        size: f.size
      })),
      texts: [...this.stagedTexts],
      senderName: this.settings.displayName,
      topicHex: this.topicHex
    }
  }

  getShareFileRecord(token: string, fileId: string): { localPath: string; name: string; size: number } | null {
    if (this.role !== 'sender' || !this.shareToken || this.shareToken !== token) {
      return null
    }
    const item = this.stagedFiles.find((f) => f.id === fileId)
    if (!item || !fs.existsSync(item.localPath)) return null
    return { localPath: item.localPath, name: item.name, size: item.size }
  }

  async destroy(): Promise<void> {
    this.destroyed = true
    this.lanDiscovery.stop()
    await this.endSession()
    await this.stopPairing()
    await this.transferSwarm.destroy()
    if (this.pairingSwarm) {
      await this.pairingSwarm.destroy().catch(() => {})
      this.pairingSwarm = null
    }
    if (this.rendezvousSwarm) {
      await this.rendezvousSwarm.destroy().catch(() => {})
      this.rendezvousSwarm = null
    }
    if (this.initialized) {
      await this.storage.cleanStaging()
    }
  }
}
