import { useState } from 'react'
import {
  Check,
  Copy,
  Edit3,
  Laptop,
  Link2,
  QrCode,
  Radio,
  Send,
  Trash2,
  UserPlus,
  Wifi,
  X
} from 'lucide-react'
import type { AppStateSnapshot } from '../../shared/types.ts'
import { isValidHexKey } from '../../shared/validation.ts'
import { QrDisplay } from '../components/QrDisplay.tsx'
import { QrScannerModal } from '../components/QrScannerModal.tsx'
import { api } from '../lib/api.ts'

export function DevicesView({ state }: { state: AppStateSnapshot }) {
  const { pairing, pairedDevices, nearbyPeers, session } = state
  const [joinCode, setJoinCode] = useState('')
  const [showScanner, setShowScanner] = useState(false)
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const hasStaged = session.stagedFiles.length > 0 || session.stagedTexts.length > 0

  const handleJoinPairing = async (code: string) => {
    const trimmed = code.trim()
    if (!isValidHexKey(trimmed)) {
      setError('Enter a valid 64-character pairing code.')
      return
    }
    setError(null)
    try {
      await api.joinPairing(trimmed)
      setJoinCode('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to join pairing')
    }
  }

  const handleCopy = async (val: string) => {
    try {
      await navigator.clipboard.writeText(val)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {}
  }

  const handleInvite = async (pubkey: string) => {
    setError(null)
    try {
      await api.inviteDevice(pubkey)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not invite device')
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-white">
          Paired &amp; Nearby Devices
        </h1>
        <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
          Pair trusted devices once to send files with one click — no code needed next time.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* PAIRING FLOW CARD */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-semibold text-zinc-900 dark:text-white">
            <UserPlus className="h-5 w-5 text-violet-500" />
            <span>Pair a New Device</span>
          </div>
          {pairing.mode !== 'idle' && (
            <button
              onClick={() => void api.stopPairing()}
              className="inline-flex items-center gap-1 rounded-xl border border-zinc-200 px-3 py-1.5 text-xs font-semibold text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300"
            >
              <X className="h-3.5 w-3.5" />
              Close Pairing
            </button>
          )}
        </div>

        {pairing.mode === 'idle' ? (
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <div className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-800/40">
              <div>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
                  Generate Pairing QR / Code
                </h3>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  Show a one-time pairing code so your other device can trust this computer.
                </p>
              </div>
              <button
                onClick={() => void api.hostPairing()}
                className="mt-4 inline-flex w-fit items-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700"
              >
                <QrCode className="h-4 w-4" />
                Start Pairing Code
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault()
                void handleJoinPairing(joinCode)
              }}
              className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-800/40"
            >
              <div>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
                  Enter or Scan Pairing Code
                </h3>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  Connect to a pairing session opened on another device.
                </p>
                <input
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value)}
                  placeholder="64-character pairing code…"
                  className="mt-3 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 font-mono text-xs text-zinc-900 focus:border-violet-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                />
              </div>
              <div className="mt-3 flex items-center gap-2">
                <button
                  type="submit"
                  disabled={!joinCode.trim()}
                  className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-white dark:text-zinc-900"
                >
                  Join Pairing
                </button>
                <button
                  type="button"
                  onClick={() => setShowScanner(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                >
                  <QrCode className="h-3.5 w-3.5 text-violet-500" />
                  Scan QR
                </button>
              </div>
            </form>
          </div>
        ) : pairing.status === 'paired' && pairing.pairedWith ? (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
            Successfully paired with <strong>{pairing.pairedWith.displayName}</strong>!
          </div>
        ) : (
          <div className="mt-4 flex flex-col items-center gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-5 sm:flex-row dark:border-zinc-800 dark:bg-zinc-800/40">
            {pairing.mode === 'hosting' && pairing.topicHex && (
              <QrDisplay value={pairing.topicHex} size={150} />
            )}
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-white">
                <Radio className="h-4 w-4 animate-pulse text-violet-500" />
                <span>
                  {pairing.mode === 'hosting'
                    ? 'Waiting for the other device to scan or paste this pairing code…'
                    : 'Connecting to pairing host…'}
                </span>
              </div>
              {pairing.topicHex && (
                <div className="flex items-center gap-2">
                  <code className="flex-1 break-all rounded-lg bg-white px-3 py-2 font-mono text-xs text-zinc-800 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-100 dark:ring-zinc-700">
                    {pairing.topicHex}
                  </code>
                  <button
                    onClick={() => void handleCopy(pairing.topicHex!)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white"
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* TRUSTED PAIRED DEVICES */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-900 dark:text-white">
            Trusted Devices ({pairedDevices.length})
          </h2>
          {!hasStaged && pairedDevices.length > 0 && (
            <span className="text-xs text-zinc-400">
              Stage files in the Send tab to invite a paired device
            </span>
          )}
        </div>

        {pairedDevices.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-200 py-8 text-center text-sm text-zinc-500 dark:border-zinc-800">
            No paired devices yet. Pair a device above or click <strong>Pair</strong> during an active transfer.
          </div>
        ) : (
          <div className="space-y-2.5">
            {pairedDevices.map((dev) => (
              <div
                key={dev.publicKey}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 p-3.5 dark:border-zinc-800"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                    <Laptop className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    {editingKey === dev.publicKey ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault()
                          void api.renameDevice(dev.publicKey, editingName).then(() => setEditingKey(null))
                        }}
                        className="flex items-center gap-1.5"
                      >
                        <input
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                          autoFocus
                          className="rounded-lg border border-violet-400 px-2 py-1 text-sm dark:bg-zinc-800 dark:text-white"
                        />
                        <button
                          type="submit"
                          className="rounded-lg bg-violet-600 px-2.5 py-1 text-xs font-semibold text-white"
                        >
                          Save
                        </button>
                      </form>
                    ) : (
                      <div className="flex items-center gap-2">
                        <span className="truncate font-semibold text-zinc-900 dark:text-white">
                          {dev.displayName}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            dev.online
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              dev.online ? 'bg-emerald-500' : 'bg-zinc-400'
                            }`}
                          />
                          {dev.online ? 'Online' : 'Offline'}
                        </span>
                      </div>
                    )}
                    <div className="mt-0.5 font-mono text-[11px] text-zinc-400">
                      {dev.publicKey.slice(0, 16)}…{dev.publicKey.slice(-8)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    disabled={!dev.online || !hasStaged}
                    onClick={() => void handleInvite(dev.publicKey)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-40"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Send Queued Items
                  </button>
                  <button
                    onClick={() => {
                      setEditingKey(dev.publicKey)
                      setEditingName(dev.displayName)
                    }}
                    title="Rename device"
                    className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
                  >
                    <Edit3 className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => void api.removeDevice(dev.publicKey)}
                    title="Remove paired device"
                    className="rounded-lg p-2 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* NEARBY LAN PEERS */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-3 flex items-center gap-2">
          <Wifi className="h-5 w-5 text-violet-500" />
          <h2 className="text-base font-semibold text-zinc-900 dark:text-white">
            Nearby on Local Wi-Fi / LAN ({nearbyPeers.length})
          </h2>
        </div>

        {nearbyPeers.length === 0 ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            No other WinCON instances detected on your local subnet yet.
          </p>
        ) : (
          <div className="space-y-2">
            {nearbyPeers.map((np) => (
              <div
                key={np.instanceId}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 p-3.5 dark:border-zinc-800"
              >
                <div>
                  <div className="font-semibold text-zinc-900 dark:text-white">
                    {np.displayName}
                  </div>
                  <div className="font-mono text-xs text-zinc-400">
                    {np.host}:{np.port}
                  </div>
                </div>
                <a
                  href={`http://${np.host}:${np.port}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 px-3 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200"
                >
                  <Link2 className="h-3.5 w-3.5 text-violet-500" />
                  http://{np.host}:{np.port}
                </a>
              </div>
            ))}
          </div>
        )}
      </div>

      {showScanner && (
        <QrScannerModal
          title="Scan Pairing QR Code"
          onDetected={(val) => {
            setShowScanner(false)
            void handleJoinPairing(val)
          }}
          onClose={() => setShowScanner(false)}
        />
      )}
    </div>
  )
}
