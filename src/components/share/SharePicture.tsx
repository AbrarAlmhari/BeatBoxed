import { useEffect, useId, useState } from 'react'
import { Download, Link2, Share2, X } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Skeleton } from '@/components/ui/Skeleton'
import { copyLink } from '@/lib/copyLink'
import { canShareFile, saveFile, shareFile } from '@/lib/share'
import { useToast } from '@/lib/toast'
import { logError } from '@/lib/log'

/**
 * A picture to post elsewhere, shown as it will look, with Share (where the
 * device's share sheet takes pictures), Save, and optionally a link. It's
 * drawn when the dialog opens.
 */
export function SharePicture({
  open,
  onClose,
  title,
  alt,
  draw,
  text,
  link,
}: {
  open: boolean
  onClose: () => void
  title: string
  /** The picture in words. */
  alt: string
  draw: () => Promise<File>
  /** Goes along with the picture in the share sheet. */
  text: string
  /** A path in the app, for Copy link. */
  link?: string
}) {
  const titleId = useId()
  const toast = useToast()
  const [picture, setPicture] = useState<{ file: File; url: string } | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    let url: string | null = null
    setPicture(null)
    setFailed(false)
    draw()
      .then((file) => {
        if (cancelled) return
        url = URL.createObjectURL(file)
        setPicture({ file, url })
      })
      .catch((err: unknown) => {
        logError('share', 'picture failed', { error: err })
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
    // Drawn once per opening; `draw` is a new function on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  async function share() {
    if (!picture) return
    try {
      if (await shareFile(picture.file, text)) onClose()
    } catch (err) {
      logError('share', 'share failed', { error: err })
      toast.show({ message: "Couldn't share that. Try saving the picture." })
    }
  }

  const native = picture ? canShareFile(picture.file) : false
  const main =
    'btn-primary min-h-12 flex-1 px-5 text-button transition-all duration-200 ease-soft active:scale-[0.98] disabled:opacity-50'
  const second =
    'btn-secondary min-h-12 flex-1 px-4 text-button transition-colors duration-200 ease-soft hover:bg-white/10 disabled:opacity-50'

  return (
    <Modal open={open} onClose={onClose} labelledBy={titleId} className="sm:max-w-[420px]">
      <div className="flex items-center gap-2 px-5 pt-2 sm:pt-4">
        <h2 id={titleId} className="flex-1 text-section-title">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="-mr-3 grid size-11 place-items-center rounded-full text-muted-foreground transition-colors duration-200 ease-soft hover:bg-white/5 hover:text-foreground"
        >
          <X className="size-5" strokeWidth={1.75} />
        </button>
      </div>
      <div className="flex min-h-0 flex-col items-center gap-4 overflow-y-auto px-5 pb-5 pt-2">
        {failed ? (
          <p role="alert" className="py-10 text-center text-body text-danger">
            Couldn't make the picture. Close this and try again.
          </p>
        ) : picture ? (
          <img
            src={picture.url}
            alt={alt}
            className="animate-fade-in aspect-[4/5] w-auto max-w-full rounded-inset border border-line max-h-[56dvh] motion-reduce:animate-none"
          />
        ) : (
          <div role="status" className="aspect-[4/5] h-[56dvh] max-h-[460px] max-w-full">
            <span className="sr-only">Making the picture…</span>
            <Skeleton className="size-full rounded-inset" />
          </div>
        )}
        <div className="flex w-full gap-2.5">
          {native && (
            <button type="button" onClick={() => void share()} className={main}>
              <Share2 className="size-4" strokeWidth={2} aria-hidden />
              Share
            </button>
          )}
          <button
            type="button"
            disabled={!picture}
            onClick={() => {
              if (!picture) return
              saveFile(picture.file)
              toast.show({ message: 'Picture saved' })
            }}
            className={native ? second : main}
          >
            <Download className="size-4" strokeWidth={2} aria-hidden />
            Save picture
          </button>
          {link && (
            <button
              type="button"
              onClick={() =>
                void copyLink(link).then((ok) => toast.show({ message: ok ? 'Link copied' : "Couldn't copy the link" }))
              }
              className={second}
            >
              <Link2 className="size-4" strokeWidth={2} aria-hidden />
              Copy link
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}
