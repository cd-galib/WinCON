import { Radio } from 'lucide-react'

export function WaitingRadar({
  title,
  subtitle
}: {
  title: string
  subtitle?: string
}) {
  return (
    <div className="flex flex-col items-center justify-center py-8 text-center">
      <div className="relative mb-5 flex h-20 w-20 items-center justify-center">
        <span className="animate-radar absolute inset-0 rounded-full bg-violet-500/25" />
        <span className="animate-radar-delay absolute inset-0 rounded-full bg-fuchsia-500/20" />
        <div className="relative flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-br from-violet-600 to-fuchsia-600 text-white shadow-md shadow-violet-500/30">
          <Radio className="h-6 w-6" />
        </div>
      </div>
      <h3 className="text-base font-semibold text-zinc-900 dark:text-white">{title}</h3>
      {subtitle && (
        <p className="mt-1 max-w-sm text-sm text-zinc-500 dark:text-zinc-400">{subtitle}</p>
      )}
    </div>
  )
}
