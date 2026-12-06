import { useState } from 'react'
import {
  CheckCircle2,
  FolderOpen,
  Laptop,
  Loader2,
  Moon,
  Server,
  Shield,
  Sun,
  Wifi
} from 'lucide-react'
import type { AppStateSnapshot, RelayTestResult, ThemePreference } from '../../shared/types.ts'
import { HostDiskBrowserModal } from '../components/HostDiskBrowserModal.tsx'
import { api } from '../lib/api.ts'

export function SettingsView({ state }: { state: AppStateSnapshot }) {
  const { settings, identity } = state
  const [displayName, setDisplayName] = useState(settings.displayName)
  const [relayCode, setRelayCode] = useState(settings.customRelayCode)
  const [relayTest, setRelayTest] = useState<RelayTestResult | null>(null)
  const [testingRelay, setTestingRelay] = useState(false)
  const [showFolderPicker, setShowFolderPicker] = useState(false)
  const [saving, setSaving] = useState(false)

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!displayName.trim()) return
    setSaving(true)
    try {
      await api.updateSettings({ displayName: displayName.trim() })
    } finally {
      setSaving(false)
    }
  }

  const handleTestAndSaveRelay = async () => {
    setTestingRelay(true)
    setRelayTest(null)
    try {
      await api.updateSettings({ relayMode: 'custom', customRelayCode: relayCode })
      const res = await api.testRelay(relayCode)
      setRelayTest(res)
    } catch (err) {
      setRelayTest({
        ok: false,
        message: err instanceof Error ? err.message : 'Relay check failed'
      })
    } finally {
      setTestingRelay(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-white">
          Settings
        </h1>
        <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
          Configure device identity, downloads, appearance, and P2P relay behavior.
        </p>
      </div>

      {/* GENERAL */}
      <div className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">General</h2>

        <form onSubmit={(e) => void handleSaveName(e)} className="space-y-1.5">
          <label className="text-sm font-medium text-zinc-700 dark:text-zinc-200">
            Device Display Name
          </label>
          <div className="flex gap-2">
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2 text-sm text-zinc-900 focus:border-violet-500 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-white"
            />
            <button
              type="submit"
              disabled={saving || displayName.trim() === settings.displayName}
              className="rounded-xl bg-zinc-900 px-4 py-2 text-sm font-semibold text-white hover:bg-zinc-800 disabled:opacity-40 dark:bg-white dark:text-zinc-900"
            >
              Save
            </button>
          </div>
          <p className="font-mono text-[11px] text-zinc-400">
            Ed25519 Device Pubkey: {identity.publicKey}
          </p>
        </form>

        <div className="border-t border-zinc-100 pt-4 dark:border-zinc-800">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium text-zinc-700 dark:text-zinc-200">
                Download Folder
              </div>
              <div className="mt-0.5 font-mono text-xs text-zinc-500 dark:text-zinc-400">
                {settings.downloadDir}
              </div>
            </div>
            <button
              onClick={() => setShowFolderPicker(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 px-3.5 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <FolderOpen className="h-4 w-4 text-violet-500" />
              Change…
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-zinc-100 pt-4 dark:border-zinc-800">
          <div>
            <div className="text-sm font-medium text-zinc-700 dark:text-zinc-200">
              Auto-accept transfers from paired devices
            </div>
            <div className="text-xs text-zinc-500 dark:text-zinc-400">
              Automatically join and download when a trusted device invites you.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.autoAcceptFromPaired}
            onChange={(e) => void api.updateSettings({ autoAcceptFromPaired: e.target.checked })}
            className="h-5 w-5 accent-violet-600"
          />
        </div>

        <div className="flex items-center justify-between border-t border-zinc-100 pt-4 dark:border-zinc-800">
          <div className="flex items-start gap-2.5">
            <Wifi className="mt-0.5 h-4 w-4 text-violet-500" />
            <div>
              <div className="text-sm font-medium text-zinc-700 dark:text-zinc-200">
                Local Wi-Fi / LAN Discovery
              </div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400">
                Broadcast presence on local subnet so nearby WinCON instances can find each other.
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.lanDiscoveryEnabled}
            onChange={(e) => void api.updateSettings({ lanDiscoveryEnabled: e.target.checked })}
            className="h-5 w-5 accent-violet-600"
          />
        </div>
      </div>

      {/* APPEARANCE */}
      <div className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">
          Appearance
        </h2>
        <div className="grid grid-cols-3 gap-2.5">
          {(
            [
              { value: 'system', label: 'System', Icon: Laptop },
              { value: 'light', label: 'Light', Icon: Sun },
              { value: 'dark', label: 'Dark', Icon: Moon }
            ] as const satisfies ReadonlyArray<{
              value: ThemePreference
              label: string
              Icon: typeof Sun
            }>
          ).map(({ value, label, Icon }) => {
            const active = settings.theme === value
            return (
              <button
                key={value}
                onClick={() => void api.updateSettings({ theme: value })}
                className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium transition ${
                  active
                    ? 'border-violet-500 bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300'
                    : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800'
                }`}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            )
          })}
        </div>
      </div>

      {/* RELAY SETTINGS */}
      <div className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center gap-2">
          <Server className="h-4 w-4 text-violet-500" />
          <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">
            Relay &amp; NAT Traversal
          </h2>
        </div>

        <div className="space-y-2.5">
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-zinc-200 p-3.5 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800/40">
            <input
              type="radio"
              name="relayMode"
              checked={settings.relayMode === 'direct'}
              onChange={() => void api.updateSettings({ relayMode: 'direct' })}
              className="mt-1 accent-violet-600"
            />
            <div>
              <div className="text-sm font-semibold text-zinc-900 dark:text-white">
                Direct P2P + DHT Hole-Punching (Default)
              </div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400">
                100% direct Noise-encrypted peer-to-peer connections with zero speed caps or file size limits.
              </div>
            </div>
          </label>

          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-zinc-200 p-3.5 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800/40">
            <input
              type="radio"
              name="relayMode"
              checked={settings.relayMode === 'custom'}
              onChange={() => void api.updateSettings({ relayMode: 'custom' })}
              className="mt-1 accent-violet-600"
            />
            <div className="flex-1">
              <div className="text-sm font-semibold text-zinc-900 dark:text-white">
                Custom Self-Hosted HyperDHT Relay
              </div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400">
                Fallback to your own relay node if symmetric NAT / strict corporate firewalls block hole-punching. Traffic remains Noise E2EE.
              </div>
            </div>
          </label>
        </div>

        {settings.relayMode === 'custom' && (
          <div className="space-y-2.5 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-800/40">
            <label className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Relay Code (relay:&lt;64-hex-pubkey&gt;@host)
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                value={relayCode}
                onChange={(e) => setRelayCode(e.target.value)}
                placeholder="relay:2a036b95...75655@203.0.113.7"
                className="flex-1 rounded-xl border border-zinc-200 bg-white px-3 py-2 font-mono text-xs text-zinc-900 focus:border-violet-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
              />
              <button
                type="button"
                disabled={testingRelay || !relayCode.trim()}
                onClick={() => void handleTestAndSaveRelay()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
              >
                {testingRelay && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save &amp; Test
              </button>
            </div>
            {relayTest && (
              <div
                className={`text-xs font-medium ${
                  relayTest.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600'
                }`}
              >
                {relayTest.message}
              </div>
            )}
          </div>
        )}
      </div>

      {/* PRIVACY / ZERO LIMITS */}
      <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-sm text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
        <Shield className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <div>
          <div className="flex items-center gap-1.5 font-semibold">
            <CheckCircle2 className="h-4 w-4" />
            <span>WinCON v{state.version} · 100% Free, Unlimited &amp; Zero Telemetry</span>
          </div>
          <p className="mt-0.5 text-xs opacity-90">
            No paywalls, no 1 GB caps, no speed limits, no crash telemetry, and no cloud servers. Transfers use Hyperswarm DHT, Noise XX E2EE, and per-chunk BLAKE2b integrity verification.
          </p>
        </div>
      </div>

      {showFolderPicker && (
        <HostDiskBrowserModal
          mode="pick-folder"
          initialDir={settings.downloadDir}
          onSelectFolder={async (folderPath) => {
            await api.updateSettings({ downloadDir: folderPath })
          }}
          onClose={() => setShowFolderPicker(false)}
        />
      )}
    </div>
  )
}
