import { useEffect, useState } from 'react'
import { ArrowUp, Check, FileText, Folder, HardDrive, Loader2, X } from 'lucide-react'
import { formatFileSize } from '../../shared/validation.ts'
import { api } from '../lib/api.ts'

interface FsEntry {
  name: string
  path: string
  isDir: boolean
  size: number
}

export function HostDiskBrowserModal({
  mode,
  initialDir,
  onSelectPaths,
  onSelectFolder,
  onClose
}: {
  mode: 'pick-items' | 'pick-folder'
  initialDir?: string
  onSelectPaths?: (paths: string[]) => Promise<void>
  onSelectFolder?: (folderPath: string) => Promise<void>
  onClose: () => void
}) {
  const [currentDir, setCurrentDir] = useState<string>(initialDir ?? '')
  const [parentDir, setParentDir] = useState<string | null>(null)
  const [shortcuts, setShortcuts] = useState<Array<{ label: string; path: string }>>([])
  const [entries, setEntries] = useState<FsEntry[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadDir = async (dir?: string) => {
    setLoading(true)
    setError(null)
    try {
      const res = await api.listDirectory(dir)
      setCurrentDir(res.currentDir)
      setParentDir(res.parentDir)
      setShortcuts(res.shortcuts)
      setEntries(res.entries)
      setSelected(new Set())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to browse directory')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadDir(initialDir)
  }, [initialDir])

  const toggleSelect = (p: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(p)) next.delete(p)
      else next.add(p)
      return next
    })
  }

  const handleConfirm = async () => {
    setSubmitting(true)
    try {
      if (mode === 'pick-folder' && onSelectFolder) {
        await onSelectFolder(currentDir)
      } else if (mode === 'pick-items' && onSelectPaths) {
        await onSelectPaths(Array.from(selected))
      }
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/70 p-4 backdrop-blur-sm">
      <div className="flex max-h-[82vh] w-full max-w-2xl flex-col rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <div className="flex items-center gap-2 font-semibold text-zinc-900 dark:text-white">
            <HardDrive className="h-5 w-5 text-violet-500" />
            <span>
              {mode === 'pick-folder'
                ? 'Choose Download Folder'
                : 'Select Files or Folders from Host Disk (Zero-Copy)'}
            </span>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-zinc-100 px-5 py-2.5 dark:border-zinc-800/80">
          {shortcuts.map((s) => (
            <button
              key={s.path}
              onClick={() => void loadDir(s.path)}
              className="rounded-lg bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              {s.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 border-b border-zinc-100 px-5 py-2 text-xs text-zinc-500 dark:border-zinc-800/80 dark:text-zinc-400">
          <button
            disabled={!parentDir}
            onClick={() => parentDir && void loadDir(parentDir)}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2 py-1 font-medium text-zinc-700 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-200"
          >
            <ArrowUp className="h-3.5 w-3.5" />
            Up
          </button>
          <span className="truncate font-mono">{currentDir}</span>
        </div>

        {error && (
          <div className="mx-5 mt-3 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-3 py-2">
          {loading ? (
            <div className="flex items-center justify-center py-12 text-zinc-400">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          ) : entries.length === 0 ? (
            <div className="py-12 text-center text-sm text-zinc-400">Folder is empty</div>
          ) : (
            <div className="space-y-0.5">
              {entries.map((entry) => {
                if (mode === 'pick-folder' && !entry.isDir) return null
                const isSelected = selected.has(entry.path)
                return (
                  <div
                    key={entry.path}
                    className={`flex items-center justify-between rounded-xl px-3 py-2 text-sm transition ${
                      isSelected
                        ? 'bg-violet-50 text-violet-900 dark:bg-violet-950/60 dark:text-violet-100'
                        : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/60'
                    }`}
                  >
                    <button
                      onClick={() => {
                        if (entry.isDir && mode === 'pick-folder') {
                          void loadDir(entry.path)
                        } else if (entry.isDir) {
                          toggleSelect(entry.path)
                        } else {
                          toggleSelect(entry.path)
                        }
                      }}
                      onDoubleClick={() => entry.isDir && void loadDir(entry.path)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      {mode === 'pick-items' && (
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                            isSelected
                              ? 'border-violet-600 bg-violet-600 text-white'
                              : 'border-zinc-300 dark:border-zinc-600'
                          }`}
                        >
                          {isSelected && <Check className="h-3 w-3" />}
                        </span>
                      )}
                      {entry.isDir ? (
                        <Folder className="h-4 w-4 shrink-0 text-amber-500" />
                      ) : (
                        <FileText className="h-4 w-4 shrink-0 text-zinc-400" />
                      )}
                      <span className="truncate font-medium text-zinc-800 dark:text-zinc-100">
                        {entry.name}
                      </span>
                    </button>

                    <div className="flex shrink-0 items-center gap-2">
                      {!entry.isDir && (
                        <span className="text-xs text-zinc-400">{formatFileSize(entry.size)}</span>
                      )}
                      {entry.isDir && mode === 'pick-items' && (
                        <button
                          onClick={() => void loadDir(entry.path)}
                          className="rounded-lg px-2 py-1 text-xs font-medium text-violet-600 hover:bg-violet-50 dark:text-violet-400 dark:hover:bg-violet-950/40"
                        >
                          Open
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <span className="text-xs text-zinc-500">
            {mode === 'pick-folder'
              ? 'Double-click or click a folder to open it'
              : `${selected.size} item(s) selected · Double-click folder to open`}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="rounded-xl px-4 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              Cancel
            </button>
            <button
              disabled={submitting || (mode === 'pick-items' && selected.size === 0)}
              onClick={() => void handleConfirm()}
              className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-violet-700 disabled:opacity-50"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {mode === 'pick-folder' ? 'Use This Folder' : `Add Selected (${selected.size})`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
