import { useEffect, useState } from 'react'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Laptop,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  X
} from 'lucide-react'
import { formatFileSize } from '../shared/validation.ts'
import { api, useWinConState } from './lib/api.ts'
import { DevicesView } from './views/DevicesView.tsx'
import { GuestSharePage } from './views/GuestSharePage.tsx'
import { ReceiveView } from './views/ReceiveView.tsx'
import { SendView } from './views/SendView.tsx'
import { SettingsView } from './views/SettingsView.tsx'

type TabId = 'send' | 'receive' | 'devices' | 'settings'

function applyThemeClass(pref: 'system' | 'light' | 'dark'): void {
  const root = document.documentElement
  const isDark =
    pref === 'dark' ||
    (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  root.classList.toggle('dark', isDark)
}

export function App() {
  const shareMatch = window.location.pathname.match(/^\/share\/([^/]+)/)
  if (shareMatch && shareMatch[1]) {
    return <GuestSharePage token={decodeURIComponent(shareMatch[1])} />
  }

  return <Dashboard />
}

function Dashboard() {
  const { state, error, connected } = useWinConState()
  const [tab, setTab] = useState<TabId>('send')
  const [collapsed, setCollapsed] = useState(false)

  useEffect(() => {
    if (!state) return
    applyThemeClass(state.settings.theme)
    if (state.settings.theme === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)')
      const onChange = () => applyThemeClass('system')
      mq.addEventListener('change', onChange)
      return () => mq.removeEventListener('change', onChange)
    }
  }, [state?.settings.theme])

  useEffect(() => {
    if (state?.session.role === 'receiver') {
      setTab('receive')
    }
  }, [state?.session.role])

  useEffect(() => {
    if (!state?.toast) return
    const timer = setTimeout(() => {
      void api.clearToast().catch(() => {})
    }, 3500)
    return () => clearTimeout(timer)
  }, [state?.toast?.id])

  if (error && !state) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 p-6 text-center dark:bg-zinc-950">
        <div className="max-w-md rounded-2xl border border-rose-200 bg-white p-6 shadow-sm dark:border-rose-900/60 dark:bg-zinc-900">
          <h1 className="text-lg font-bold text-rose-700 dark:text-rose-300">
            Cannot Connect to WinCON Backend
          </h1>
          <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{error}</p>
          <p className="mt-3 text-xs text-zinc-400">
            Start the server with <code>npm run dev</code> or <code>npm start</code>.
          </p>
        </div>
      </div>
    )
  }

  if (!state) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-zinc-50 dark:bg-zinc-950">
        <Loader2 className="h-8 w-8 animate-spin text-violet-500" />
        <p className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
          Starting WinCON P2P engine…
        </p>
      </div>
    )
  }

  const navItems: Array<{
    id: TabId
    label: string
    Icon: typeof ArrowUpFromLine
    badge?: number
  }> = [
    { id: 'send', label: 'Send', Icon: ArrowUpFromLine },
    { id: 'receive', label: 'Receive', Icon: ArrowDownToLine },
    {
      id: 'devices',
      label: 'Devices',
      Icon: Laptop,
      badge: state.pairedDevices.filter((d) => d.online).length || undefined
    },
    { id: 'settings', label: 'Settings', Icon: Settings }
  ]

  return (
    <div className="flex min-h-screen bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      {/* DESKTOP SIDEBAR */}
      <aside
        className={`hidden shrink-0 flex-col border-r border-zinc-200 bg-white transition-all md:flex dark:border-zinc-800 dark:bg-zinc-900 ${
          collapsed ? 'w-20' : 'w-60'
        }`}
      >
        <div className="flex h-16 items-center justify-between px-4">
          <div className="flex items-center gap-2.5 overflow-hidden">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-fuchsia-600 font-bold text-white shadow-sm">
              W
            </div>
            {!collapsed && (
              <div className="truncate">
                <div className="text-sm font-bold tracking-tight">WinCON</div>
                <div className="text-[11px] text-zinc-400">P2P &amp; LAN</div>
              </div>
            )}
          </div>
          <button
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-2">
          {navItems.map(({ id, label, Icon, badge }) => {
            const active = tab === id
            return (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                  active
                    ? 'bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300'
                    : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/70'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-violet-500' : ''}`} />
                  {!collapsed && <span>{label}</span>}
                </span>
                {!collapsed && badge !== undefined && (
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                    {badge}
                  </span>
                )}
              </button>
            )
          })}
        </nav>

        {!collapsed && (
          <div className="border-t border-zinc-100 p-4 text-xs dark:border-zinc-800">
            <div className="flex items-center gap-2 font-medium text-zinc-700 dark:text-zinc-200">
              <span
                className={`h-2 w-2 rounded-full ${
                  connected ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              <span className="truncate">{state.identity.displayName}</span>
            </div>
            {state.lanUrls[0] && (
              <div className="mt-1 truncate font-mono text-[11px] text-zinc-400">
                {state.lanUrls[0]}
              </div>
            )}
          </div>
        )}
      </aside>

      {/* MAIN CONTENT */}
      <div className="flex min-w-0 flex-1 flex-col pb-20 md:pb-6">
        {/* INCOMING PAIRED INVITE BANNERS */}
        {state.incomingInvites.length > 0 && (
          <div className="space-y-2 border-b border-violet-200 bg-violet-50 px-4 py-3 dark:border-violet-900/50 dark:bg-violet-950/40">
            {state.incomingInvites.map((inv) => (
              <div
                key={inv.id}
                className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3"
              >
                <div className="text-sm">
                  <strong>{inv.fromName}</strong> wants to send{' '}
                  {inv.fileCount > 0 && `${inv.fileCount} file(s)`}
                  {inv.fileCount > 0 && inv.textCount > 0 && ' & '}
                  {inv.textCount > 0 && `${inv.textCount} text(s)`}
                  {inv.totalSize > 0 && ` (${formatFileSize(inv.totalSize)})`}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => void api.respondToInvite(inv.id, false)}
                    className="rounded-xl border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                  >
                    Decline
                  </button>
                  <button
                    onClick={() => void api.respondToInvite(inv.id, true)}
                    className="rounded-xl bg-violet-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-violet-700"
                  >
                    Accept &amp; Connect
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <main className="flex-1 px-4 py-6 sm:px-8">
          {tab === 'send' && <SendView state={state} />}
          {tab === 'receive' && <ReceiveView state={state} />}
          {tab === 'devices' && <DevicesView state={state} />}
          {tab === 'settings' && <SettingsView state={state} />}
        </main>
      </div>

      {/* MOBILE BOTTOM NAV */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 flex border-t border-zinc-200 bg-white md:hidden dark:border-zinc-800 dark:bg-zinc-900">
        {navItems.map(({ id, label, Icon }) => {
          const active = tab === id
          return (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex flex-1 flex-col items-center gap-1 py-2.5 text-[11px] font-medium ${
                active ? 'text-violet-600 dark:text-violet-400' : 'text-zinc-500'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span>{label}</span>
            </button>
          )
        })}
      </nav>

      {/* TOAST */}
      {state.toast && (
        <div className="fixed bottom-20 right-4 z-50 flex items-center gap-2.5 rounded-2xl border border-zinc-200 bg-white px-4 py-3 text-sm font-medium shadow-lg md:bottom-6 dark:border-zinc-700 dark:bg-zinc-800">
          <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          <span>{state.toast.message}</span>
          <button
            onClick={() => void api.clearToast()}
            className="rounded p-0.5 text-zinc-400 hover:text-zinc-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  )
}
export default App
