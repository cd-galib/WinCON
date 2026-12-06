import b4a from 'b4a'
import c from 'compact-encoding'
import crypto from 'hypercore-crypto'
import type { ProtomuxCodec } from 'protomux'
import type { FileOffer, TextOffer, TransferOffer } from '../../shared/types.ts'
import {
  isSafeRelativePath,
  isValidHexKey,
  MAX_DISPLAY_NAME_LEN,
  MAX_FILES_PER_TRANSFER,
  MAX_TEXT_LENGTH,
  toRelativePath
} from '../../shared/validation.ts'

export const PROTOCOL_VERSION = 1
export const CONTROL_PROTOCOL = 'wincon/control'
export const DRIVE_PROTOCOL = 'wincon/drive'

const TOPIC_AUTH_CONTEXT = b4a.from('wincon/topic-auth/v1')
const DEVICE_AUTH_CONTEXT = b4a.from('wincon/device-auth/v1')
const RENDEZVOUS_CONTEXT = b4a.from('wincon/rendezvous/v1')

export type TopicAuthRole = 'sender' | 'receiver'

const ROLE_TAG: Record<TopicAuthRole, Uint8Array> = {
  sender: b4a.from([1]),
  receiver: b4a.from([2])
}

export function topicProof(
  topicHex: string,
  nonceHex: string,
  handshakeHash: Uint8Array,
  role: TopicAuthRole
): string {
  return b4a.toString(
    crypto.hash([
      TOPIC_AUTH_CONTEXT,
      ROLE_TAG[role],
      b4a.from(topicHex, 'hex'),
      handshakeHash,
      b4a.from(nonceHex, 'hex')
    ]),
    'hex'
  )
}

export function deviceAuthDigest(handshakeHash: Uint8Array): Uint8Array {
  return crypto.hash([DEVICE_AUTH_CONTEXT, handshakeHash])
}

export function signDeviceAuth(handshakeHash: Uint8Array, secretKey: Uint8Array): string {
  return b4a.toString(crypto.sign(deviceAuthDigest(handshakeHash), secretKey), 'hex')
}

export function verifyDeviceAuth(
  handshakeHash: Uint8Array,
  signatureHex: string,
  publicKeyHex: string
): boolean {
  try {
    const pub = b4a.from(publicKeyHex, 'hex')
    const sig = b4a.from(signatureHex, 'hex')
    if (pub.byteLength !== 32 || sig.byteLength !== 64) return false
    return crypto.verify(deviceAuthDigest(handshakeHash), sig, pub)
  } catch {
    return false
  }
}

export function deriveRendezvousTopic(pubkeyA: Uint8Array, pubkeyB: Uint8Array): Uint8Array {
  const cmp = b4a.compare(pubkeyA, pubkeyB)
  const first = cmp <= 0 ? pubkeyA : pubkeyB
  const second = cmp <= 0 ? pubkeyB : pubkeyA
  return crypto.hash([RENDEZVOUS_CONTEXT, first, second])
}

export interface TopicChallenge {
  type: 'challenge'
  nonce: string
}

export interface TopicAuth {
  type: 'auth'
  proof: string
}

export interface PairingInfoMsg {
  type: 'pairing-info'
  devicePubkey: string
  displayName: string
  deviceType: string
  signature: string
}

export interface RememberVoteMsg {
  type: 'remember-vote'
  transferId: string
  vote: 'remember' | 'no'
}

export interface TransferStartMsg {
  type: 'transfer-start'
  transferId: string
  totalFiles: number
  totalBytes: number
}

export interface TransferReadyMsg {
  type: 'transfer-ready'
  transferId: string
  files: TransferOffer[]
}

export interface DownloadRequestMsg {
  type: 'download-request'
  transferId: string
  fileId: string
  fileName: string
  path: string
  totalBytes: number
  startChunk?: number
}

export interface DownloadProgressMsg {
  type: 'download-progress'
  transferId: string
  fileId: string
  fileName: string
  bytesTransferred: number
  totalBytes: number
}

export interface DownloadCompleteMsg {
  type: 'download-complete'
  transferId: string
  fileId: string
  fileName: string
}

export interface DownloadFailedMsg {
  type: 'download-failed'
  transferId: string
  fileId: string
  fileName: string
  message: string
  paused?: boolean
}

export interface DeviceInviteMsg {
  type: 'invite'
  displayName: string
  deviceType: string
  topic: string
  fileCount: number
  textCount: number
  totalSize: number
}

export interface DeviceInviteResponseMsg {
  type: 'invite-response'
  topic: string
  response: 'declined'
}

export interface SessionEndMsg {
  type: 'session-end'
}

export type PeerControlMessage =
  | TopicChallenge
  | TopicAuth
  | PairingInfoMsg
  | RememberVoteMsg
  | TransferStartMsg
  | TransferReadyMsg
  | DownloadRequestMsg
  | DownloadProgressMsg
  | DownloadCompleteMsg
  | DownloadFailedMsg
  | DeviceInviteMsg
  | DeviceInviteResponseMsg
  | SessionEndMsg

function isSmallStr(v: unknown, max = 256): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= max
}

function isNonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0
}

function isValidOffer(offer: unknown): offer is TransferOffer {
  if (!offer || typeof offer !== 'object') return false
  const o = offer as Record<string, unknown>
  if (!isSmallStr(o.id, 128) || !isSmallStr(o.transferId, 128)) return false
  if (o.kind === 'text') {
    return typeof o.content === 'string' && o.content.length <= MAX_TEXT_LENGTH
  }
  if (o.kind === 'file') {
    if (!isSmallStr(o.name, 255) || !isSmallStr(o.path, 4096) || !isNonNegInt(o.size)) {
      return false
    }
    const rel = toRelativePath(o.path)
    return isSafeRelativePath(rel)
  }
  return false
}

export function isValidControlMessage(raw: unknown): raw is PeerControlMessage {
  if (!raw || typeof raw !== 'object') return false
  const msg = raw as Record<string, unknown>
  switch (msg.type) {
    case 'challenge':
      return isValidHexKey(msg.nonce)
    case 'auth':
      return isValidHexKey(msg.proof)
    case 'pairing-info':
      return (
        isValidHexKey(msg.devicePubkey) &&
        isSmallStr(msg.displayName, MAX_DISPLAY_NAME_LEN) &&
        isSmallStr(msg.deviceType, 32) &&
        typeof msg.signature === 'string' &&
        /^[0-9a-f]{128}$/i.test(msg.signature)
      )
    case 'remember-vote':
      return (
        isSmallStr(msg.transferId, 128) &&
        (msg.vote === 'remember' || msg.vote === 'no')
      )
    case 'transfer-start':
      return (
        isSmallStr(msg.transferId, 128) &&
        isNonNegInt(msg.totalFiles) &&
        isNonNegInt(msg.totalBytes)
      )
    case 'transfer-ready':
      return (
        isSmallStr(msg.transferId, 128) &&
        Array.isArray(msg.files) &&
        msg.files.length <= MAX_FILES_PER_TRANSFER &&
        msg.files.every(isValidOffer)
      )
    case 'download-request':
      return (
        isSmallStr(msg.transferId, 128) &&
        isSmallStr(msg.fileId, 128) &&
        isSmallStr(msg.fileName, 255) &&
        isSmallStr(msg.path, 4096) &&
        isNonNegInt(msg.totalBytes) &&
        (msg.startChunk === undefined || isNonNegInt(msg.startChunk))
      )
    case 'download-progress':
      return (
        isSmallStr(msg.transferId, 128) &&
        isSmallStr(msg.fileId, 128) &&
        isSmallStr(msg.fileName, 255) &&
        isNonNegInt(msg.bytesTransferred) &&
        isNonNegInt(msg.totalBytes)
      )
    case 'download-complete':
      return (
        isSmallStr(msg.transferId, 128) &&
        isSmallStr(msg.fileId, 128) &&
        isSmallStr(msg.fileName, 255)
      )
    case 'download-failed':
      return (
        isSmallStr(msg.transferId, 128) &&
        isSmallStr(msg.fileId, 128) &&
        isSmallStr(msg.fileName, 255) &&
        typeof msg.message === 'string' &&
        msg.message.length <= 512
      )
    case 'invite':
      return (
        isSmallStr(msg.displayName, MAX_DISPLAY_NAME_LEN) &&
        isSmallStr(msg.deviceType, 32) &&
        isValidHexKey(msg.topic) &&
        isNonNegInt(msg.fileCount) &&
        isNonNegInt(msg.textCount) &&
        isNonNegInt(msg.totalSize)
      )
    case 'invite-response':
      return isValidHexKey(msg.topic) && msg.response === 'declined'
    case 'session-end':
      return true
    default:
      return false
  }
}

export interface DriveControlMsg {
  type: 'start' | 'done' | 'cancel'
  transferId: string
  totalSize?: number
  chunkSize?: number
  totalChunks?: number
  reason?: string
}

export interface ChunkFrame {
  transferId: string
  index: number
  hash: Uint8Array
  data: Uint8Array
}

export const chunkFrameEncoding: ProtomuxCodec<ChunkFrame> = {
  preencode(state, m) {
    c.string.preencode(state, m.transferId)
    c.uint.preencode(state, m.index)
    c.fixed32.preencode(state, m.hash)
    c.uint8array.preencode(state, m.data)
  },
  encode(state, m) {
    c.string.encode(state, m.transferId)
    c.uint.encode(state, m.index)
    c.fixed32.encode(state, m.hash)
    c.uint8array.encode(state, m.data)
  },
  decode(state) {
    const transferId = c.string.decode(state)
    const index = c.uint.decode(state)
    const hash = c.fixed32.decode(state)
    const data = c.uint8array.decode(state)
    return { transferId, index, hash, data }
  }
}
