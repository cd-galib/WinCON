import { useEffect, useState } from 'react'
import QRCode from 'qrcode'

export function QrDisplay({ value, size = 180 }: { value: string; size?: number }) {
  const [dataUrl, setDataUrl] = useState<string>('')

  useEffect(() => {
    let cancelled = false
    if (!value) {
      setDataUrl('')
      return
    }
    QRCode.toDataURL(value, {
      width: size * 2,
      margin: 2,
      color: { dark: '#18181b', light: '#ffffff' }
    })
      .then((url) => {
        if (!cancelled) setDataUrl(url)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [value, size])

  if (!dataUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className="rounded-2xl bg-zinc-100 dark:bg-zinc-800 animate-pulse"
      />
    )
  }

  return (
    <div className="inline-flex rounded-2xl bg-white p-2.5 shadow-sm ring-1 ring-zinc-200 dark:ring-zinc-700">
      <img src={dataUrl} alt="QR code" style={{ width: size, height: size }} className="rounded-lg" />
    </div>
  )
}
