import { useEffect, useState } from 'react'
import { ArrowDownToLine, Check, Copy, ExternalLink, FileText, Loader2, ShieldCheck } from 'lucide-react'
import { formatFileSize } from '../../shared/validation.ts'
import { api } from '../lib/api.ts'

export function GuestSharePage({ token }: { token: string }) {
  const [data, setData] = useState<{
    senderName: string
    topicHex: string
    files: Array<{ id: string; name: string; relativePath: string; size: number }>
    texts: Array<{ id: string; content: string; createdAt: number }>
  } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  useEffect(() => {
    api
      .getGuestShare(token)
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Share link not available'))
  }, [token])

  const copyText = async (id: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val)
      setCopiedId(id)
      setTimeout(() => setCopiedId(null), 1500)
    } catch {}
  }

  return (
    <div className="min-h-screen bg-zinc-50 px-4 py-10 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <div className="mx-auto max-w-2xl space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-fuchsia-600 font-bold text-white shadow">
              W
            </div>
            <div>
              <h1 className="text-xl font-bold">WinCON Guest Download</h1>
              <p className="text-xs text-zinc-500">Direct local network transfer · No app required</p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5" />
            Direct Stream
          </span>
        </div>

        {error ? (
          <div className="rounded-2xl border border-rose-200 bg-white p-6 text-center dark:border-rose-900/60 dark:bg-zinc-900">
            <h2 className="text-base font-semibold text-rose-700 dark:text-rose-300">{error}</h2>
            <p className="mt-1 text-sm text-zinc-500">
              Ask the sender to keep their WinCON share session active.
            </p>
          </div>
        ) : !data ? (
          <div className="flex items-center justify-center rounded-2xl border border-zinc-200 bg-white py-16 dark:border-zinc-800 dark:bg-zinc-900">
            <Loader2 className="h-7 w-7 animate-spin text-violet-500" />
          </div>
        ) : (
          <>
            <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
              <div className="text-sm text-zinc-500">
                Shared by <strong className="text-zinc-900 dark:text-white">{data.senderName}</strong>
              </div>
              <div className="mt-1 text-xs text-zinc-400">
                {data.files.length} file(s) ·{' '}
                {formatFileSize(data.files.reduce((acc, f) => acc + f.size, 0))}
              </div>
            </div>

            {data.texts.length > 0 && (
              <div className="space-y-2.5 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Shared Text &amp; Links
                </h2>
                {data.texts.map((t) => (
                  <div
                    key={t.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-zinc-50 p-3 dark:bg-zinc-800/60"
                  >
                    <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-sm">{t.content}</p>
                    <div className="flex gap-2">
                      {/^https?:\/\/\S+$/i.test(t.content.trim()) && (
                        <a
                          href={t.content.trim()}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          <ExternalLink className="h-3.5 w-3.5" /> Open
                        </a>
                      )}
                      <button
                        onClick={() => void copyText(t.id, t.content)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                      >
                        {copiedId === t.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedId === t.id ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {data.files.length > 0 && (
              <div className="space-y-2.5 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Files
                </h2>
                {data.files.map((f) => (
                  <div
                    key={f.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 p-3.5 dark:border-zinc-800"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <FileText className="h-5 w-5 shrink-0 text-violet-500" />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold">{f.relativePath}</div>
                        <div className="text-xs text-zinc-400">{formatFileSize(f.size)}</div>
                      </div>
                    </div>
                    <a
                      href={`/api/share/${encodeURIComponent(token)}/file/${encodeURIComponent(f.id)}`}
                      download={f.name}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700"
                    >
                      <ArrowDownToLine className="h-4 w-4" />
                      Download
                    </a>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
