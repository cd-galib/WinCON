import { useEffect, useState } from 'react'
import type { AppSettings, AppStateSnapshot, RelayTestResult } from '../../shared/types.ts'

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {})
    }
  })
  const body = (await res.json().catch(() => ({}))) as { error?: string } & T
  if (!res.ok) {
    throw new Error(body.error || `Request failed (${res.status})`)
  }
  return body
}

export const api = {
  getState: () => reqJson<AppStateSnapshot>('/api/state'),

  clearToast: () => reqJson<{ ok: boolean }>('/api/toast/clear', { method: 'POST' }),

  listDirectory: (dir?: string) =>
    reqJson<{
      currentDir: string
      parentDir: string | null
      shortcuts: Array<{ label: string; path: string }>
      entries: Array<{ name: string; path: string; isDir: boolean; size: number }>
    }>(`/api/fs/list${dir ? `?dir=${encodeURIComponent(dir)}` : ''}`),

  uploadFiles: async (files: Array<{ file: File; relativePath: string }>) => {
    const fd = new FormData()
    fd.append(
      'relativePaths',
      JSON.stringify(files.map((f) => f.relativePath || f.file.name))
    )
    for (const item of files) {
      fd.append('files', item.file, item.file.name)
    }
    const res = await fetch('/api/send/upload', { method: 'POST', body: fd })
    const body = (await res.json().catch(() => ({}))) as { error?: string; ok?: boolean }
    if (!res.ok) throw new Error(body.error || 'Upload failed')
    return body
  },

  stageDiskPaths: (paths: string[]) =>
    reqJson<{ ok: boolean }>('/api/send/disk', {
      method: 'POST',
      body: JSON.stringify({ paths })
    }),

  removeStagedFile: (id: string) =>
    reqJson<{ ok: boolean }>(`/api/send/file/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  addTextSnippet: (content: string) =>
    reqJson<{ ok: boolean }>('/api/send/text', {
      method: 'POST',
      body: JSON.stringify({ content })
    }),

  removeTextSnippet: (id: string) =>
    reqJson<{ ok: boolean }>(`/api/send/text/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  startSend: () => reqJson<{ ok: boolean; topicHex: string }>('/api/send/start', { method: 'POST' }),

  endSession: () => reqJson<{ ok: boolean }>('/api/session/end', { method: 'POST' }),

  joinReceive: (code: string) =>
    reqJson<{ ok: boolean }>('/api/receive/join', {
      method: 'POST',
      body: JSON.stringify({ code })
    }),

  downloadFile: (fileId: string) =>
    reqJson<{ ok: boolean }>(`/api/receive/download/${encodeURIComponent(fileId)}`, {
      method: 'POST'
    }),

  downloadAll: () => reqJson<{ ok: boolean }>('/api/receive/download-all', { method: 'POST' }),

  pauseDownload: (fileId: string) =>
    reqJson<{ ok: boolean }>(`/api/receive/pause/${encodeURIComponent(fileId)}`, {
      method: 'POST'
    }),

  pairSessionPeer: (peerKey: string) =>
    reqJson<{ ok: boolean }>('/api/session/pair-peer', {
      method: 'POST',
      body: JSON.stringify({ peerKey })
    }),

  hostPairing: () =>
    reqJson<{ ok: boolean; topicHex: string }>('/api/pairing/host', { method: 'POST' }),

  joinPairing: (code: string) =>
    reqJson<{ ok: boolean }>('/api/pairing/join', {
      method: 'POST',
      body: JSON.stringify({ code })
    }),

  stopPairing: () => reqJson<{ ok: boolean }>('/api/pairing/stop', { method: 'POST' }),

  renameDevice: (pubkey: string, displayName: string) =>
    reqJson<{ ok: boolean }>(`/api/devices/${encodeURIComponent(pubkey)}`, {
      method: 'PATCH',
      body: JSON.stringify({ displayName })
    }),

  removeDevice: (pubkey: string) =>
    reqJson<{ ok: boolean }>(`/api/devices/${encodeURIComponent(pubkey)}`, {
      method: 'DELETE'
    }),

  inviteDevice: (pubkey: string) =>
    reqJson<{ ok: boolean }>(`/api/devices/${encodeURIComponent(pubkey)}/invite`, {
      method: 'POST'
    }),

  respondToInvite: (id: string, accept: boolean) =>
    reqJson<{ ok: boolean }>(`/api/invites/${encodeURIComponent(id)}/respond`, {
      method: 'POST',
      body: JSON.stringify({ accept })
    }),

  updateSettings: (partial: Partial<AppSettings>) =>
    reqJson<AppSettings>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(partial)
    }),

  testRelay: (code: string) =>
    reqJson<RelayTestResult>('/api/relay/test', {
      method: 'POST',
      body: JSON.stringify({ code })
    }),

  getGuestShare: (token: string) =>
    reqJson<{
      senderName: string
      topicHex: string
      files: Array<{ id: string; name: string; relativePath: string; size: number }>
      texts: Array<{ id: string; content: string; createdAt: number }>
    }>(`/api/share/${encodeURIComponent(token)}`)
}

export function useWinConState(): {
  state: AppStateSnapshot | null
  error: string | null
  connected: boolean
} {
  const [state, setState] = useState<AppStateSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [connected, setConnected] = useState(false)

  useEffect(() => {
    let closed = false
    let ws: WebSocket | null = null
    let timer: ReturnType<typeof setTimeout> | null = null

    api
      .getState()
      .then((snap) => {
        if (!closed) {
          setState(snap)
          setError(null)
        }
      })
      .catch((err) => {
        if (!closed) setError(err instanceof Error ? err.message : 'Cannot reach WinCON backend')
      })

    const connectWs = () => {
      if (closed) return
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      ws = new WebSocket(`${proto}//${window.location.host}/ws`)
      ws.onopen = () => {
        if (!closed) {
          setConnected(true)
          setError(null)
        }
      }
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(String(evt.data)) as { type?: string; data?: AppStateSnapshot }
          if (msg.type === 'state' && msg.data && !closed) {
            setState(msg.data)
          }
        } catch {}
      }
      ws.onclose = () => {
        if (closed) return
        setConnected(false)
        timer = setTimeout(connectWs, 1500)
      }
      ws.onerror = () => {
        ws?.close()
      }
    }

    connectWs()
    return () => {
      closed = true
      if (timer) clearTimeout(timer)
      ws?.close()
    }
  }, [])

  return { state, error, connected }
}
