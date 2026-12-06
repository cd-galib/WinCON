import { useEffect, useRef, useState } from 'react'
import jsQR from 'jsqr'
import { Camera, ImageUp, X } from 'lucide-react'

function extractQrPayload(raw: string): string {
  const trimmed = raw.trim()
  try {
    const u = new URL(trimmed)
    const code = u.searchParams.get('code')
    if (code) return code.trim()
  } catch {}
  return trimmed
}

export function QrScannerModal({
  title,
  onDetected,
  onClose
}: {
  title: string
  onDetected: (value: string) => void
  onClose: () => void
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [status, setStatus] = useState<string>('Starting camera…')

  useEffect(() => {
    let stopped = false
    let stream: MediaStream | null = null
    let raf = 0

    const start = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setCameraError('Webcam access requires localhost or HTTPS. Import a QR image below.')
          return
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' }
        })
        if (stopped) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        const video = videoRef.current
        if (!video) return
        video.srcObject = stream
        await video.play()
        setStatus('Point camera at QR code')

        const scan = () => {
          if (stopped) return
          const v = videoRef.current
          const c = canvasRef.current
          if (v && c && v.readyState >= 2 && v.videoWidth > 0) {
            c.width = v.videoWidth
            c.height = v.videoHeight
            const ctx = c.getContext('2d', { willReadFrequently: true })
            if (ctx) {
              ctx.drawImage(v, 0, 0, c.width, c.height)
              const imgData = ctx.getImageData(0, 0, c.width, c.height)
              const code = jsQR(imgData.data, imgData.width, imgData.height)
              if (code?.data) {
                onDetected(extractQrPayload(code.data))
                return
              }
            }
          }
          raf = requestAnimationFrame(scan)
        }
        raf = requestAnimationFrame(scan)
      } catch (err) {
        if (!stopped) {
          setCameraError(
            err instanceof Error
              ? err.message
              : 'Camera unavailable. You can import a QR image instead.'
          )
        }
      }
    }

    void start()
    return () => {
      stopped = true
      if (raf) cancelAnimationFrame(raf)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [onDetected])

  const handleImageImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const bitmap = await createImageBitmap(file)
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Canvas unavailable')
      ctx.drawImage(bitmap, 0, 0)
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const decoded = jsQR(imgData.data, imgData.width, imgData.height)
      if (!decoded?.data) {
        setCameraError('No QR code found in the selected image.')
        return
      }
      onDetected(extractQrPayload(decoded.data))
    } catch {
      setCameraError('Could not read that image file.')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-zinc-900 dark:text-white">
            <Camera className="h-5 w-5 text-violet-500" />
            <span>{title}</span>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {!cameraError ? (
          <div className="relative overflow-hidden rounded-xl bg-zinc-950">
            <video ref={videoRef} muted playsInline className="aspect-square w-full object-cover" />
            <div className="pointer-events-none absolute inset-8 rounded-2xl border-2 border-violet-400/80 shadow-[0_0_0_9999px_rgba(9,9,11,0.5)]" />
            <div className="absolute bottom-3 left-0 right-0 text-center text-xs font-medium text-white/90">
              {status}
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
            {cameraError}
          </div>
        )}

        <canvas ref={canvasRef} className="hidden" />

        <div className="mt-4 flex items-center justify-between gap-3">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-zinc-200 px-3.5 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800">
            <ImageUp className="h-4 w-4 text-violet-500" />
            <span>Import QR image</span>
            <input type="file" accept="image/*" className="hidden" onChange={handleImageImport} />
          </label>
          <button
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}
