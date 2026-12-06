import crypto from 'hypercore-crypto'
import b4a from 'b4a'
import { describe, expect, it } from 'vitest'
import {
  formatFileSize,
  isPathSafe,
  isSafeRelativePath,
  isValidHexKey,
  parseRelayCode,
  sanitizeFileName
} from '../shared/validation.ts'
import {
  deriveRendezvousTopic,
  isValidControlMessage,
  signDeviceAuth,
  topicProof,
  verifyDeviceAuth
} from '../server/p2p/protocol.ts'

describe('validation & security boundaries', () => {
  it('validates 64-char hex keys', () => {
    expect(isValidHexKey('a'.repeat(64))).toBe(true)
    expect(isValidHexKey('ABCDEF01'.repeat(8))).toBe(true)
    expect(isValidHexKey('g'.repeat(64))).toBe(false)
    expect(isValidHexKey('a'.repeat(63))).toBe(false)
    expect(isValidHexKey(null)).toBe(false)
  })

  it('rejects directory traversal and null bytes in paths', () => {
    expect(isPathSafe('C:\\Users\\Galib\\Downloads\\test.bin')).toBe(true)
    expect(isPathSafe('../secret.txt')).toBe(false)
    expect(isPathSafe('foo/../../bar')).toBe(false)
    expect(isPathSafe('foo\0bar')).toBe(false)
    expect(isPathSafe('')).toBe(false)

    expect(isSafeRelativePath('photos/holiday/img.jpg')).toBe(true)
    expect(isSafeRelativePath('/etc/passwd')).toBe(false)
    expect(isSafeRelativePath('C:\\Windows\\system32')).toBe(false)
    expect(isSafeRelativePath('sub/../evil')).toBe(false)
  })

  it('parses custom relay codes safely', () => {
    const key = '12ab'.repeat(16)
    expect(parseRelayCode(`relay:${key}@203.0.113.7`)).toEqual({
      keyHex: key,
      host: '203.0.113.7'
    })
    expect(parseRelayCode(`${key}@relay.example.com:443`)).toEqual({
      keyHex: key,
      host: 'relay.example.com:443'
    })
    expect(parseRelayCode('relay:badkey@1.2.3.4')).toBeNull()
    expect(parseRelayCode('not-a-relay')).toBeNull()
  })

  it('sanitizes filenames and formats sizes', () => {
    expect(sanitizeFileName('../../evil/file.txt')).toBe('.._.._evil_file.txt')
    expect(sanitizeFileName('..')).toBe('file')
    expect(formatFileSize(512)).toBe('512 B')
    expect(formatFileSize(1536)).toBe('1.50 KB')
    expect(formatFileSize(10 * 1024 * 1024)).toBe('10.0 MB')
  })
})

describe('crypto proofs & control message validation', () => {
  it('binds topic proof to role, topic, nonce, and Noise handshakeHash', () => {
    const topic = b4a.toString(crypto.randomBytes(32), 'hex')
    const nonce = b4a.toString(crypto.randomBytes(32), 'hex')
    const hh = crypto.randomBytes(32)

    const senderProof = topicProof(topic, nonce, hh, 'sender')
    const receiverProof = topicProof(topic, nonce, hh, 'receiver')

    expect(senderProof).toMatch(/^[0-9a-f]{64}$/)
    expect(senderProof).not.toBe(receiverProof)
    expect(senderProof).toBe(topicProof(topic, nonce, hh, 'sender'))
    expect(senderProof).not.toBe(topicProof(topic, nonce, crypto.randomBytes(32), 'sender'))
  })

  it('signs and verifies Ed25519 device identity auth', () => {
    const kp = crypto.keyPair()
    const hh = crypto.randomBytes(32)
    const pubHex = b4a.toString(kp.publicKey, 'hex')
    const sig = signDeviceAuth(hh, kp.secretKey)

    expect(verifyDeviceAuth(hh, sig, pubHex)).toBe(true)
    expect(verifyDeviceAuth(crypto.randomBytes(32), sig, pubHex)).toBe(false)
    expect(verifyDeviceAuth(hh, '00'.repeat(64), pubHex)).toBe(false)
  })

  it('derives symmetric rendezvous topics regardless of peer order', () => {
    const a = crypto.keyPair().publicKey
    const b = crypto.keyPair().publicKey
    expect(b4a.equals(deriveRendezvousTopic(a, b), deriveRendezvousTopic(b, a))).toBe(true)
  })

  it('validates inbound control messages and rejects unsafe offers', () => {
    expect(
      isValidControlMessage({
        type: 'transfer-ready',
        transferId: 't1',
        files: [
          {
            id: 'f1',
            transferId: 't1',
            kind: 'file',
            name: 'hello.txt',
            path: '/folder/hello.txt',
            size: 123
          }
        ]
      })
    ).toBe(true)

    expect(
      isValidControlMessage({
        type: 'transfer-ready',
        transferId: 't1',
        files: [
          {
            id: 'f1',
            transferId: 't1',
            kind: 'file',
            name: 'evil.txt',
            path: '/../../etc/passwd',
            size: 10
          }
        ]
      })
    ).toBe(false)
  })
})
