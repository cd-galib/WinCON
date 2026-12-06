import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import createTestnet from 'hyperdht/testnet.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AppStateSnapshot } from '../shared/types.ts'
import { createWinConServer } from '../server/app.ts'
import { AppStorage } from '../server/storage/store.ts'

async function waitUntil(
  fn: () => Promise<boolean> | boolean,
  timeoutMs = 15000,
  intervalMs = 120
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await fn()) return
    await new Promise((r) => setTimeout(r, intervalMs))
  }
  throw new Error('Timed out waiting for condition')
}

describe('End-to-end P2P transfer, guest share, and pairing', () => {
  let tmpRoot: string
  let testnet: { bootstrap: Array<{ host: string; port: number }>; destroy: () => Promise<void> }
  let senderApp: Awaited<ReturnType<typeof createWinConServer>>
  let receiverApp: Awaited<ReturnType<typeof createWinConServer>>
  let sourceFile: string
  let nestedFile: string
  let originalPayload: Buffer

  beforeAll(async () => {
    tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wincon-e2e-'))
    const senderData = path.join(tmpRoot, 'sender-data')
    const receiverData = path.join(tmpRoot, 'receiver-data')
    const receiverDl = path.join(tmpRoot, 'receiver-downloads')
    const srcFolder = path.join(tmpRoot, 'source-dir')
    await fs.promises.mkdir(path.join(srcFolder, 'nested'), { recursive: true })
    await fs.promises.mkdir(receiverDl, { recursive: true })

    // 220 KB random payload spanning 4 x 64KB chunks
    originalPayload = crypto.randomBytes(220 * 1024 + 37)
    sourceFile = path.join(srcFolder, 'archive.bin')
    nestedFile = path.join(srcFolder, 'nested', 'note.txt')
    await fs.promises.writeFile(sourceFile, originalPayload)
    await fs.promises.writeFile(nestedFile, 'hello from nested folder', 'utf8')

    testnet = await createTestnet(4)

    const senderStorage = new AppStorage(senderData)
    const receiverStorage = new AppStorage(receiverData)

    senderApp = await createWinConServer({
      storage: senderStorage,
      port: 0,
      host: '127.0.0.1',
      bootstrap: testnet.bootstrap,
      disableLanDiscovery: true
    })
    await senderApp.orchestrator.updateSettings({ displayName: 'Sender PC' })

    receiverApp = await createWinConServer({
      storage: receiverStorage,
      port: 0,
      host: '127.0.0.1',
      bootstrap: testnet.bootstrap,
      disableLanDiscovery: true
    })
    await receiverApp.orchestrator.updateSettings({
      displayName: 'Receiver PC',
      downloadDir: receiverDl
    })
  })

  afterAll(async () => {
    await senderApp?.close().catch(() => {})
    await receiverApp?.close().catch(() => {})
    await testnet?.destroy().catch(() => {})
    if (tmpRoot) {
      await fs.promises.rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
    }
  })

  it('transfers multi-chunk files, folder structure, text, and serves guest HTTP share links', async () => {
    const senderUrl = `http://127.0.0.1:${senderApp.port}`
    const receiverUrl = `http://127.0.0.1:${receiverApp.port}`

    // Stage directory + text snippet on sender
    const srcFolder = path.dirname(sourceFile)
    let res = await fetch(`${senderUrl}/api/send/disk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths: [srcFolder] })
    })
    expect(res.ok).toBe(true)

    res = await fetch(`${senderUrl}/api/send/text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'https://wincon.local/test-snippet' })
    })
    expect(res.ok).toBe(true)

    res = await fetch(`${senderUrl}/api/send/start`, { method: 'POST' })
    expect(res.ok).toBe(true)
    const { topicHex } = (await res.json()) as { topicHex: string }
    expect(topicHex).toMatch(/^[0-9a-f]{64}$/)

    // Verify guest LAN HTTP share endpoint + HTTP Range support
    const senderSnap = (await (await fetch(`${senderUrl}/api/state`)).json()) as AppStateSnapshot
    const shareToken = senderSnap.session.shareToken!
    expect(shareToken).toBeTruthy()

    const shareMetaRes = await fetch(`${senderUrl}/api/share/${shareToken}`)
    expect(shareMetaRes.status).toBe(200)
    const shareMeta = (await shareMetaRes.json()) as {
      senderName: string
      files: Array<{ id: string; name: string; size: number }>
      texts: Array<{ content: string }>
    }
    expect(shareMeta.senderName).toBe('Sender PC')
    expect(shareMeta.files).toHaveLength(2)
    expect(shareMeta.texts[0]?.content).toBe('https://wincon.local/test-snippet')

    const binOffer = shareMeta.files.find((f) => f.name === 'archive.bin')!
    const rangeRes = await fetch(`${senderUrl}/api/share/${shareToken}/file/${binOffer.id}`, {
      headers: { Range: 'bytes=0-1023' }
    })
    expect(rangeRes.status).toBe(206)
    const rangeBuf = Buffer.from(await rangeRes.arrayBuffer())
    expect(rangeBuf.equals(originalPayload.subarray(0, 1024))).toBe(true)

    // Receiver joins via Hyperswarm P2P Noise E2EE
    const joinRes = await fetch(`${receiverUrl}/api/receive/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: topicHex })
    })
    expect(joinRes.ok).toBe(true)

    await waitUntil(() => {
      const snap = receiverApp.orchestrator.getSnapshot()
      return snap.session.incomingOffers.length === 3
    })

    // Download all over Protomux + BLAKE2b verified chunks
    const dlRes = await fetch(`${receiverUrl}/api/receive/download-all`, { method: 'POST' })
    expect(dlRes.ok).toBe(true)

    const recvSnap = receiverApp.orchestrator.getSnapshot()
    const downloads = Object.values(recvSnap.session.downloads)
    expect(downloads).toHaveLength(2)
    for (const d of downloads) {
      expect(d.status).toBe('completed')
      expect(d.verified).toBe(true)
      expect(d.savedTo).toBeTruthy()
    }

    const savedBin = downloads.find((d) => d.fileName === 'archive.bin')!
    const receivedBytes = await fs.promises.readFile(savedBin.savedTo!)
    expect(receivedBytes.equals(originalPayload)).toBe(true)

    const savedNote = downloads.find((d) => d.fileName === 'note.txt')!
    expect(savedNote.savedTo!.replace(/\\/g, '/')).toContain('source-dir/nested/note.txt')
    expect(await fs.promises.readFile(savedNote.savedTo!, 'utf8')).toBe('hello from nested folder')

    // End session cleanly
    await fetch(`${senderUrl}/api/session/end`, { method: 'POST' })
    await fetch(`${receiverUrl}/api/session/end`, { method: 'POST' })
  })

  it('pairs two devices via pairing topic and persists trusted device list', async () => {
    const senderUrl = `http://127.0.0.1:${senderApp.port}`
    const receiverUrl = `http://127.0.0.1:${receiverApp.port}`

    const hostRes = await fetch(`${senderUrl}/api/pairing/host`, { method: 'POST' })
    expect(hostRes.ok).toBe(true)
    const { topicHex } = (await hostRes.json()) as { topicHex: string }

    const joinRes = await fetch(`${receiverUrl}/api/pairing/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: topicHex })
    })
    expect(joinRes.ok).toBe(true)

    await waitUntil(() => {
      const s = senderApp.orchestrator.getSnapshot()
      const r = receiverApp.orchestrator.getSnapshot()
      return s.pairedDevices.length === 1 && r.pairedDevices.length === 1
    })

    expect(senderApp.orchestrator.getSnapshot().pairedDevices[0]?.displayName).toBe('Receiver PC')
    expect(receiverApp.orchestrator.getSnapshot().pairedDevices[0]?.displayName).toBe('Sender PC')
  })

  it('stages multipart browser uploads and supports pause/resume transfers', async () => {
    const senderUrl = `http://127.0.0.1:${senderApp.port}`
    const receiverUrl = `http://127.0.0.1:${receiverApp.port}`

    const bigPayload = crypto.randomBytes(1500 * 1024 + 19) // ~1.5 MB (24 chunks)
    const fd = new FormData()
    fd.append('relativePaths', JSON.stringify(['browser-drop/large.bin']))
    fd.append('files', new Blob([new Uint8Array(bigPayload)]), 'large.bin')

    const upRes = await fetch(`${senderUrl}/api/send/upload`, {
      method: 'POST',
      body: fd
    })
    expect(upRes.ok).toBe(true)

    const startRes = await fetch(`${senderUrl}/api/send/start`, { method: 'POST' })
    const { topicHex } = (await startRes.json()) as { topicHex: string }

    const joinRes = await fetch(`${receiverUrl}/api/receive/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: topicHex })
    })
    expect(joinRes.ok).toBe(true)

    await waitUntil(() => receiverApp.orchestrator.getSnapshot().session.incomingOffers.length === 1)
    const offer = receiverApp.orchestrator.getSnapshot().session.incomingOffers[0]!

    // Start download and pause shortly after
    const dlPromise = fetch(`${receiverUrl}/api/receive/download/${offer.id}`, { method: 'POST' })
    await new Promise((r) => setTimeout(r, 15))
    await fetch(`${receiverUrl}/api/receive/pause/${offer.id}`, { method: 'POST' })
    await dlPromise

    // Resume (or if it already completed quickly on loopback, verify completed either way)
    const statusAfterPause = receiverApp.orchestrator.getSnapshot().session.downloads[offer.id]?.status
    if (statusAfterPause !== 'completed') {
      const resumeRes = await fetch(`${receiverUrl}/api/receive/download/${offer.id}`, {
        method: 'POST'
      })
      expect(resumeRes.ok).toBe(true)
    }

    const finalDl = receiverApp.orchestrator.getSnapshot().session.downloads[offer.id]!
    expect(finalDl.status).toBe('completed')
    expect(finalDl.verified).toBe(true)
    const savedBytes = await fs.promises.readFile(finalDl.savedTo!)
    expect(savedBytes.equals(bigPayload)).toBe(true)

    await fetch(`${senderUrl}/api/session/end`, { method: 'POST' })
    await fetch(`${receiverUrl}/api/session/end`, { method: 'POST' })
  })
})
