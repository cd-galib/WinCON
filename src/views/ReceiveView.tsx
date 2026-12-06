import { useState } from 'react'
import {
  ArrowDownToLine,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  ExternalLink,
  FileText,
  FolderOpen,
  Pause,
  Play,
  QrCode,
  ShieldCheck,
  UserPlus,
  X
} from 'lucide-react'
import type { AppStateSnapshot, FileOffer, TextOffer } from '../../shared/types.ts'
import { formatFileSize, isValidHexKey } from '../../shared/validation.ts'
import { QrScannerModal } from '../components/QrScannerModal.tsx'
import { WaitingRadar } from '../components/WaitingRadar.tsx'
import { api } from '../lib/api.ts'

function isHttpUrl(val: string): boolean {
  return /^https?:\/\/\S+$/i.test(val.trim())
}

function stageLabel(stage: AppStateSnapshot['session']['connectStage']): {
  title: string
  subtitle: string
} {
  switch (stage) {
    case 'searching':
      return {
        title: 'Looking for the sender…',
        subtitle: 'Querying the Hyperswarm DHT. Make sure WinCON is open on the sender device.'
      }
    case 'found':
      return {
        title: 'Sender found',
        subtitle: 'Establishing encrypted Noise connection…'
      }
    case 'handshaking':
      return {
        title: 'Completing secure handshake…',
        subtitle: 'Verifying Noise session and topic proof.'
      }
    case 'relaying':
      return {
        title: 'Connecting via custom relay…',
        subtitle: 'End-to-end encryption stays intact across the relay.'
      }
    default:
      return {
        title: 'Connecting…',
        subtitle: 'Waiting for sender metadata.'
      }
  }
}

export function ReceiveView({ state }: { state: AppStateSnapshot }) {
  const { session, settings } = state
  const [codeInput, setCodeInput] = useState('')
  const [showScanner, setShowScanner] = useState(false)
  const [joining, setJoining] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const isReceiving = session.role === 'receiver'
  const fileOffers = session.incomingOffers.filter((o): o is FileOffer => o.kind === 'file')
  const textOffers = session.incomingOffers.filter((o): o is TextOffer => o.kind === 'text')

  const handleJoin = async (rawCode: string) => {
    const clean = rawCode.trim()
    if (!isValidHexKey(clean)) {
      setError('Enter a valid 64-character hex connection code.')
      return
    }
    setError(null)
    setJoining(true)
    try {
      await api.joinReceive(clean)
      setCodeInput('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to join session')
    } finally {
      setJoining(false)
    }
  }

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (text) setCodeInput(text.trim())
    } catch {}
  }

  const handleCopyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(id)
      setTimeout(() => setCopiedId(null), 1600)
    } catch {}
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-white">
            Receive Files &amp; Text
          </h1>
          <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
            Enter a 64-character code or scan a QR code to stream files directly into{' '}
            <span className="font-mono text-xs">{settings.downloadDir}</span>.
          </p>
        </div>
        {isReceiving && (
          <button
            onClick={() => void api.endSession()}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-200 px-4 py-2 text-sm font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <X className="h-4 w-4" />
            Leave Session
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
          {error}
        </div>
      )}

      {!isReceiving && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void handleJoin(codeInput)
            }}
            className="space-y-4"
          >
            <div>
              <label className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Connection Code (64 Hex Characters)
              </label>
              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <input
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value)}
                  placeholder="Paste 64-character code…"
                  className="flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 font-mono text-sm text-zinc-900 focus:border-violet-500 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-white"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handlePaste()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 px-3.5 py-2.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <ClipboardPaste className="h-4 w-4" />
                    Paste
                  </button>
                  <button
                    type="submit"
                    disabled={joining || !codeInput.trim()}
                    className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-violet-700 disabled:opacity-50"
                  >
                    Connect
                  </button>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-zinc-100 pt-4 dark:border-zinc-800">
              <span className="text-xs text-zinc-500">
                Have a QR code on another screen or saved image?
              </span>
              <button
                type="button"
                onClick={() => setShowScanner(true)}
                className="inline-flex items-center gap-2 rounded-xl border border-zinc-200 px-3.5 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <QrCode className="h-4 w-4 text-violet-500" />
                Scan or Import QR
              </button>
            </div>
          </form>
        </div>
      )}

      {isReceiving && session.connectStage !== 'connected' && session.incomingOffers.length === 0 && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          {session.senderEnded ? (
            <div className="py-8 text-center">
              <h3 className="text-base font-semibold text-zinc-900 dark:text-white">
                Sender ended the session
              </h3>
              <p className="mt-1 text-sm text-zinc-500">
                Leave this session to connect with a new code.
              </p>
            </div>
          ) : (
            <WaitingRadar
              title={stageLabel(session.connectStage).title}
              subtitle={session.connectError || stageLabel(session.connectStage).subtitle}
            />
          )}
        </div>
      )}

      {isReceiving && session.peers.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-4 py-3 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          {session.peers.map((peer) => (
            <div key={peer.peerKey} className="flex w-full items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 text-sm">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                <span className="font-semibold text-zinc-900 dark:text-white">
                  Connected to {peer.displayName}
                </span>
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {peer.connectionType === 'relay' ? 'Relay E2EE' : 'Direct P2P E2EE'}
                </span>
              </div>
              {!peer.remembered && peer.authed && (
                <button
                  disabled={peer.pairVoteSent}
                  onClick={() => void api.pairSessionPeer(peer.peerKey)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 px-3 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-60 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  {peer.pairVoteSent ? 'Pair Requested…' : 'Pair Device'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {isReceiving && textOffers.length > 0 && (
        <div className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">
            Shared Text &amp; Links ({textOffers.length})
          </h2>
          <div className="space-y-2.5">
            {textOffers.map((t) => (
              <div
                key={t.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-100 bg-zinc-50 p-3.5 dark:border-zinc-800 dark:bg-zinc-800/50"
              >
                <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-sm text-zinc-800 dark:text-zinc-100">
                  {t.content}
                </p>
                <div className="flex shrink-0 items-center gap-2">
                  {isHttpUrl(t.content) && (
                    <a
                      href={t.content.trim()}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-700"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open
                    </a>
                  )}
                  <button
                    onClick={() => void handleCopyText(t.id, t.content)}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                  >
                    {copiedId === t.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-500" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" /> Copy
                      </>
                    )}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {isReceiving && fileOffers.length > 0 && (
        <div className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-zinc-900 dark:text-white">
                Incoming Files ({fileOffers.length})
              </h2>
              <p className="text-xs text-zinc-500">
                Total size:{' '}
                {formatFileSize(fileOffers.reduce((acc, f) => acc + f.size, 0))} · BLAKE2b chunk verified
              </p>
            </div>
            <button
              onClick={() => void api.downloadAll()}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:from-violet-700 hover:to-fuchsia-700"
            >
              <ArrowDownToLine className="h-4 w-4" />
              Download All
            </button>
          </div>

          <div className="space-y-2.5">
            {fileOffers.map((f) => {
              const dl = session.downloads[f.id]
              const status = dl?.status ?? 'ready'
              const transferred = dl?.bytesTransferred ?? 0
              const pct = f.size > 0 ? Math.min(100, Math.round((transferred / f.size) * 100)) : 100

              return (
                <div
                  key={f.id}
                  className="rounded-xl border border-zinc-200 p-3.5 dark:border-zinc-800"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <FileText className="h-5 w-5 shrink-0 text-violet-500" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-zinc-900 dark:text-white">
                          {dl?.relativePath || f.name}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                          <span>{formatFileSize(f.size)}</span>
                          {status === 'downloading' && dl && (
                            <span className="text-violet-600 dark:text-violet-400">
                              {pct}% · {formatFileSize(dl.speedBps)}/s
                            </span>
                          )}
                          {status === 'paused' && <span className="text-amber-600">Paused ({pct}%)</span>}
                          {status === 'completed' && (
                            <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Saved &amp; BLAKE2b Verified
                            </span>
                          )}
                          {status === 'failed' && (
                            <span className="text-rose-600">{dl?.error || 'Download failed'}</span>
                          )}
                        </div>
                        {dl?.savedTo && (
                          <div className="mt-1 flex items-center gap-1 truncate font-mono text-[11px] text-zinc-400">
                            <FolderOpen className="h-3 w-3 shrink-0" />
                            {dl.savedTo}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {status === 'downloading' ? (
                        <button
                          onClick={() => void api.pauseDownload(f.id)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 px-3 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200"
                        >
                          <Pause className="h-3.5 w-3.5" />
                          Pause
                        </button>
                      ) : status !== 'completed' ? (
                        <button
                          onClick={() => void api.downloadFile(f.id)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-900"
                        >
                          {status === 'paused' || status === 'failed' ? (
                            <>
                              <Play className="h-3.5 w-3.5" /> Resume
                            </>
                          ) : (
                            <>
                              <ArrowDownToLine className="h-3.5 w-3.5" /> Download
                            </>
                          )}
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {(status === 'downloading' || status === 'paused') && (
                    <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                      <div
                        className={`h-full transition-all ${
                          status === 'paused'
                            ? 'bg-amber-500'
                            : 'bg-gradient-to-r from-violet-600 to-fuchsia-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {showScanner && (
        <QrScannerModal
          title="Scan Sender QR Code"
          onDetected={(val) => {
            setShowScanner(false)
            setCodeInput(val)
            void handleJoin(val)
          }}
          onClose={() => setShowScanner(false)}
        />
      )}
    </div>
  )
}
