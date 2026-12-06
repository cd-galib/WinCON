export type TransferRole = 'sender' | 'receiver' | null

export type ConnectStage =
  | 'idle'
  | 'searching'
  | 'found'
  | 'handshaking'
  | 'relaying'
  | 'connected'
  | 'failed'

export type RelayMode = 'direct' | 'custom'
export type ThemePreference = 'system' | 'light' | 'dark'

export interface StagedFileItem {
  id: string
  name: string
  relativePath: string
  size: number
  source: 'upload' | 'disk'
}

export interface StagedTextItem {
  id: string
  content: string
  createdAt: number
}

export interface FileOffer {
  id: string
  transferId: string
  kind: 'file'
  name: string
  path: string
  size: number
}

export interface TextOffer {
  id: string
  transferId: string
  kind: 'text'
  content: string
}

export type TransferOffer = FileOffer | TextOffer

export interface ConnectedPeer {
  peerKey: string
  devicePubkey?: string
  displayName: string
  deviceType: string
  connectionType: 'direct' | 'relay'
  authed: boolean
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

export type DownloadStatus =
  | 'ready'
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'failed'

export interface DownloadItemState {
  fileId: string
  fileName: string
  relativePath: string
  totalBytes: number
  bytesTransferred: number
  speedBps: number
  status: DownloadStatus
  savedTo?: string
  error?: string
  verified?: boolean
}

export interface DeviceIdentityPublic {
  publicKey: string
  displayName: string
  deviceType: 'desktop'
}

export interface PairedDevice {
  publicKey: string
  displayName: string
  deviceType: string
  pairedAt: number
  lastSeenAt: number
  online?: boolean
}

export interface NearbyLanPeer {
  instanceId: string
  displayName: string
  devicePubkey: string
  host: string
  port: number
  lastSeenAt: number
}

export interface IncomingInvite {
  id: string
  fromPubkey: string
  fromName: string
  topic: string
  fileCount: number
  textCount: number
  totalSize: number
  receivedAt: number
}

export interface AppSettings {
  displayName: string
  downloadDir: string
  autoAcceptFromPaired: boolean
  theme: ThemePreference
  relayMode: RelayMode
  customRelayCode: string
  lanDiscoveryEnabled: boolean
}

export interface SessionSnapshot {
  role: TransferRole
  topicHex: string | null
  shareToken: string | null
  transferId: string | null
  connectStage: ConnectStage
  connectError: string | null
  stagedFiles: StagedFileItem[]
  stagedTexts: StagedTextItem[]
  peers: ConnectedPeer[]
  incomingOffers: TransferOffer[]
  downloads: Record<string, DownloadItemState>
  senderEnded: boolean
}

export interface PairingSnapshot {
  mode: 'idle' | 'hosting' | 'joining'
  topicHex: string | null
  status: 'idle' | 'waiting' | 'connecting' | 'paired' | 'failed'
  error: string | null
  pairedWith: { publicKey: string; displayName: string } | null
}

export interface ToastNotice {
  id: number
  kind: 'info' | 'success' | 'error'
  message: string
}

export interface AppStateSnapshot {
  appName: string
  version: string
  identity: DeviceIdentityPublic
  settings: AppSettings
  lanUrls: string[]
  port: number
  session: SessionSnapshot
  pairing: PairingSnapshot
  pairedDevices: PairedDevice[]
  nearbyPeers: NearbyLanPeer[]
  incomingInvites: IncomingInvite[]
  toast: ToastNotice | null
}

export interface RelayTestResult {
  ok: boolean
  latencyMs?: number
  message: string
}
