import { useRef, useState } from 'react'
import {
  Check,
  Copy,
  FileText,
  FolderUp,
  Globe,
  HardDrive,
  Link2,
  Loader2,
  MessageSquarePlus,
  QrCode,
  Send,
  ShieldCheck,
  Trash2,
  UploadCloud,
  UserPlus,
  Users,
  X
} from 'lucide-react'
import type { AppStateSnapshot } from '../../shared/types.ts'
import { formatFileSize } from '../../shared/validation.ts'
import { HostDiskBrowserModal } from '../components/HostDiskBrowserModal.tsx'
import { QrDisplay } from '../components/QrDisplay.tsx'
import { WaitingRadar } from '../components/WaitingRadar.tsx'
import { api } from '../lib/api.ts'

async function readAllDroppedEntries(
  items: DataTransferItemList
): Promise<Array<{ file: File; relativePath: string }>> {
  const out: Array<{ file: File; relativePath: string }> = []

  const walkEntry = async (entry: FileSystemEntry, prefix = ''): Promise<void> => {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry
      const file = await new Promise<File>((resolve, reject) => {
        fileEntry.file(resolve, reject)
      })
      out.push({ file, relativePath: prefix ? `${prefix}/${file.name}` : file.name })
    } else if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry
      const reader = dirEntry.createReader()
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name
      const readBatch = async (): Promise<void> => {
        const entries = await new Promise<FileSystemEntry[]>((resolve, reject) => {
          reader.readEntries(resolve, reject)
        })
        if (entries.length === 0) return
        for (const child of entries) {
          await walkEntry(child, nextPrefix)
        }
        await readBatch()
      }
      await readBatch()
    }
  }

  const entries: FileSystemEntry[] = []
  for (let i = 0; i < items.length; i++) {
    const entry = items[i]?.webkitGetAsEntry?.()
    if (entry) entries.push(entry)
  }

  if (entries.length > 0) {
    for (const e of entries) await walkEntry(e)
    return out
  }

  return []
}

export function SendView({ state }: { state: AppStateSnapshot }) {
  const { session, pairedDevices, lanUrls, port } = state
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [starting, setStarting] = useState(false)
  const [snippetInput, setSnippetInput] = useState('')
  const [showDiskModal, setShowDiskModal] = useState(false)
  const [qrMode, setQrMode] = useState<'p2p' | 'web'>('p2p')
  const [copiedField, setCopiedField] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const folderInputRef = useRef<HTMLInputElement | null>(null)

  const isHosting = session.role === 'sender' && Boolean(session.topicHex)
  const totalBytes = session.stagedFiles.reduce((acc, f) => acc + f.size, 0)
  const totalItems = session.stagedFiles.length + session.stagedTexts.length

  const baseShareHost = lanUrls[0] ?? `http://localhost:${port}`
  const webShareUrl = session.shareToken ? `${baseShareHost}/share/${session.shareToken}` : ''

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedField(key)
      setTimeout(() => setCopiedField(null), 1800)
    } catch {}
  }

  const handleUploadList = async (items: Array<{ file: File; relativePath: string }>) => {
    if (items.length === 0) return
    setUploading(true)
    setError(null)
    try {
      await api.uploadFiles(items)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload files')
    } finally {
      setUploading(false)
    }
  }

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    setDragging(false)
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      const walked = await readAllDroppedEntries(e.dataTransfer.items)
      if (walked.length > 0) {
        await handleUploadList(walked)
        return
      }
    }
    const files = Array.from(e.dataTransfer.files).map((f) => ({
      file: f,
      relativePath: f.webkitRelativePath || f.name
    }))
    await handleUploadList(files)
  }

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files
    if (!list || list.length === 0) return
    const items = Array.from(list).map((f) => ({
      file: f,
      relativePath: f.webkitRelativePath || f.name
    }))
    e.target.value = ''
    await handleUploadList(items)
  }

  const handleAddText = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!snippetInput.trim()) return
    setError(null)
    try {
      await api.addTextSnippet(snippetInput)
      setSnippetInput('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add text')
    }
  }

  const handleStartSharing = async () => {
    setStarting(true)
    setError(null)
    try {
      await api.startSend()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start sharing session')
    } finally {
      setStarting(false)
    }
  }

  const onlinePaired = pairedDevices.filter((d) => d.online)

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-white">
            {isHosting ? 'Sharing Active' : 'Send Files & Text'}
          </h1>
          <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
            {isHosting
              ? 'Share the 64-char P2P code, QR, or LAN browser link. Unlimited size, end-to-end encrypted.'
              : 'Drop files, pick folders, browse host disk zero-copy, or paste a text snippet.'}
          </p>
        </div>
        {isHosting && (
          <button
            onClick={() => void api.endSession()}
            className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-950/70"
          >
            <X className="h-4 w-4" />
            End Session
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
          {error}
        </div>
      )}

      {isHosting && session.topicHex && (
        <div className="grid gap-5 lg:grid-cols-5">
          <div className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm lg:col-span-3 dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                Noise E2EE Active
              </span>
              <span className="text-xs text-zinc-400">
                {session.stagedFiles.length} file(s) · {formatFileSize(totalBytes)}
              </span>
            </div>

            <div>
              <label className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                64-Char P2P Connection Code
              </label>
              <div className="mt-1.5 flex items-center gap-2">
                <code className="flex-1 break-all rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 font-mono text-xs text-zinc-800 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-100">
                  {session.topicHex}
                </code>
                <button
                  onClick={() => void copyText('code', session.topicHex!)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-violet-600 px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-violet-700"
                >
                  {copiedField === 'code' ? (
                    <>
                      <Check className="h-4 w-4" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" /> Copy
                    </>
                  )}
                </button>
              </div>
            </div>

            {webShareUrl && (
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  <Globe className="h-3.5 w-3.5 text-violet-500" />
                  Browser Guest Link (Same Wi-Fi / LAN — No App Required)
                </label>
                <div className="mt-1.5 flex items-center gap-2">
                  <input
                    readOnly
                    value={webShareUrl}
                    className="flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-200"
                  />
                  <button
                    onClick={() => void copyText('web', webShareUrl)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                  >
                    {copiedField === 'web' ? (
                      <>
                        <Check className="h-4 w-4 text-emerald-500" /> Copied
                      </>
                    ) : (
                      <>
                        <Link2 className="h-4 w-4" /> Copy Link
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {onlinePaired.length > 0 && (
              <div className="border-t border-zinc-100 pt-3 dark:border-zinc-800">
                <div className="mb-2 text-xs font-semibold text-zinc-500">
                  Quick-invite online paired devices:
                </div>
                <div className="flex flex-wrap gap-2">
                  {onlinePaired.map((d) => (
                    <button
                      key={d.publicKey}
                      onClick={() => void api.inviteDevice(d.publicKey)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-semibold text-violet-700 hover:bg-violet-100 dark:border-violet-900/60 dark:bg-violet-950/50 dark:text-violet-300"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Send to {d.displayName}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-col items-center justify-center rounded-2xl border border-zinc-200 bg-white p-5 text-center shadow-sm lg:col-span-2 dark:border-zinc-800 dark:bg-zinc-900">
            <div className="mb-3 inline-flex rounded-xl bg-zinc-100 p-1 text-xs font-medium dark:bg-zinc-800">
              <button
                onClick={() => setQrMode('p2p')}
                className={`rounded-lg px-3 py-1 transition ${
                  qrMode === 'p2p'
                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-700 dark:text-white'
                    : 'text-zinc-500'
                }`}
              >
                P2P App QR
              </button>
              <button
                onClick={() => setQrMode('web')}
                className={`rounded-lg px-3 py-1 transition ${
                  qrMode === 'web'
                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-700 dark:text-white'
                    : 'text-zinc-500'
                }`}
              >
                Browser QR
              </button>
            </div>
            <QrDisplay value={qrMode === 'p2p' ? session.topicHex : webShareUrl} size={172} />
            <p className="mt-2.5 text-xs text-zinc-500 dark:text-zinc-400">
              {qrMode === 'p2p'
                ? 'Scan from another WinCON Receive screen'
                : 'Scan with any phone camera to download over Wi-Fi'}
            </p>
          </div>
        </div>
      )}

      {isHosting && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 font-semibold text-zinc-900 dark:text-white">
              <Users className="h-4 w-4 text-violet-500" />
              <span>Connected Peers ({session.peers.length})</span>
            </div>
          </div>
          {session.peers.length === 0 ? (
            <WaitingRadar
              title="Waiting for someone to connect…"
              subtitle="Keep this tab/server running until your recipient finishes downloading."
            />
          ) : (
            <div className="space-y-3">
              {session.peers.map((peer) => {
                const pct =
                  peer.activeDownload && peer.activeDownload.totalBytes > 0
                    ? Math.round(
                        (peer.activeDownload.bytesTransferred / peer.activeDownload.totalBytes) * 100
                      )
                    : 0
                return (
                  <div
                    key={peer.peerKey}
                    className="rounded-xl border border-zinc-200 p-3.5 dark:border-zinc-800"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                        <span className="font-semibold text-zinc-900 dark:text-white">
                          {peer.displayName}
                        </span>
                        <span className="rounded-md bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                          {peer.connectionType === 'relay' ? 'Via Relay' : 'Direct P2P'}
                        </span>
                        {peer.remembered && (
                          <span className="rounded-md bg-violet-50 px-2 py-0.5 text-xs font-medium text-violet-700 dark:bg-violet-950/50 dark:text-violet-300">
                            Paired
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-zinc-500">{peer.filesDone} file(s) sent</span>
                        {!peer.remembered && peer.authed && (
                          <button
                            disabled={peer.pairVoteSent}
                            onClick={() => void api.pairSessionPeer(peer.peerKey)}
                            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-60 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                          >
                            <UserPlus className="h-3.5 w-3.5" />
                            {peer.pairVoteSent ? 'Pair Requested…' : 'Pair'}
                          </button>
                        )}
                      </div>
                    </div>
                    {peer.activeDownload && (
                      <div className="mt-2.5">
                        <div className="mb-1 flex justify-between text-xs text-zinc-500">
                          <span className="truncate">{peer.activeDownload.fileName}</span>
                          <span>{pct}%</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                          <div
                            className="h-full bg-gradient-to-r from-violet-600 to-fuchsia-500 transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* DROPZONE & STAGING */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => void handleDrop(e)}
          className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-8 text-center transition ${
            dragging
              ? 'border-violet-500 bg-violet-50/70 dark:bg-violet-950/30'
              : 'border-zinc-200 hover:border-zinc-300 dark:border-zinc-700 dark:hover:border-zinc-600'
          }`}
        >
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-50 text-violet-600 dark:bg-violet-950/60 dark:text-violet-400">
            {uploading ? (
              <Loader2 className="h-6 w-6 animate-spin" />
            ) : (
              <UploadCloud className="h-6 w-6" />
            )}
          </div>
          <p className="text-sm font-semibold text-zinc-900 dark:text-white">
            {uploading ? 'Staging files…' : 'Drag & drop files or folders here'}
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Or pick from your browser or directly from host disk (zero-copy)
          </p>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
            >
              <UploadCloud className="h-4 w-4" />
              Browse Files
            </button>
            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              <FolderUp className="h-4 w-4 text-amber-500" />
              Add Folder
            </button>
            <button
              type="button"
              onClick={() => setShowDiskModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-violet-200 bg-violet-50 px-3.5 py-2 text-xs font-semibold text-violet-700 hover:bg-violet-100 dark:border-violet-900/60 dark:bg-violet-950/50 dark:text-violet-300"
            >
              <HardDrive className="h-4 w-4" />
              Browse Host Disk (Zero-Copy)
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => void handleFilePick(e)}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            {...({ webkitdirectory: '' } as Record<string, string>)}
            className="hidden"
            onChange={(e) => void handleFilePick(e)}
          />
        </div>

        <form onSubmit={(e) => void handleAddText(e)} className="mt-4 flex gap-2">
          <input
            value={snippetInput}
            onChange={(e) => setSnippetInput(e.target.value)}
            placeholder="Paste a text snippet or URL to send…"
            className="flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-violet-500 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-white"
          />
          <button
            type="submit"
            disabled={!snippetInput.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 px-4 py-2.5 text-sm font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <MessageSquarePlus className="h-4 w-4 text-violet-500" />
            Add Text
          </button>
        </form>

        {totalItems > 0 && (
          <div className="mt-5 space-y-2 border-t border-zinc-100 pt-4 dark:border-zinc-800">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-zinc-400">
              <span>
                Queued Items ({totalItems}) · {formatFileSize(totalBytes)}
              </span>
              {!isHosting && (
                <button
                  disabled={starting}
                  onClick={() => void handleStartSharing()}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 px-4 py-2 text-sm font-semibold normal-case tracking-normal text-white shadow-sm hover:from-violet-700 hover:to-fuchsia-700 disabled:opacity-60"
                >
                  {starting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <QrCode className="h-4 w-4" />
                  )}
                  Generate Share Code &amp; Link
                </button>
              )}
            </div>

            <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
              {session.stagedTexts.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-zinc-100 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-800/50"
                >
                  <div className="min-w-0 flex-1">
                    <span className="mr-2 rounded bg-fuchsia-100 px-1.5 py-0.5 text-[11px] font-semibold text-fuchsia-700 dark:bg-fuchsia-950 dark:text-fuchsia-300">
                      TEXT
                    </span>
                    <span className="truncate text-zinc-800 dark:text-zinc-200">{t.content}</span>
                  </div>
                  <button
                    onClick={() => void api.removeTextSnippet(t.id)}
                    className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-200 hover:text-rose-600 dark:hover:bg-zinc-700"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}

              {session.stagedFiles.map((f) => (
                <div
                  key={f.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-zinc-100 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-800/50"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <FileText className="h-4 w-4 shrink-0 text-violet-500" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-zinc-800 dark:text-zinc-100">
                        {f.relativePath}
                      </div>
                      <div className="text-xs text-zinc-400">
                        {formatFileSize(f.size)} · {f.source === 'disk' ? 'Zero-copy disk' : 'Uploaded'}
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={() => void api.removeStagedFile(f.id)}
                    className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-200 hover:text-rose-600 dark:hover:bg-zinc-700"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {showDiskModal && (
        <HostDiskBrowserModal
          mode="pick-items"
          onSelectPaths={async (paths) => {
            await api.stageDiskPaths(paths)
          }}
          onClose={() => setShowDiskModal(false)}
        />
      )}
    </div>
  )
}
