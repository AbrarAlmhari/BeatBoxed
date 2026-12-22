import { useId } from 'react'
import { X } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'

const mac = /Mac|iPhone|iPad/.test(navigator.platform)
const ROWS: { keys: string[]; what: string }[] = [
  { keys: [mac ? '⌘ K' : 'Ctrl K', '/'], what: 'Quick search' },
  { keys: ['N'], what: 'New review' },
  { keys: ['Space'], what: 'Play or pause' },
  { keys: ['?'], what: 'This list' },
]

/** The keyboard shortcuts, on "?". */
export function ShortcutsHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  const titleId = useId()
  return (
    <Modal open={open} onClose={onClose} labelledBy={titleId} className="sm:max-w-sm">
      <div className="flex items-center gap-2 px-5 pt-3">
        <h2 id={titleId} className="flex-1 text-section-title">
          Keyboard shortcuts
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
      <dl className="flex flex-col divide-y divide-line px-5 pb-4 pt-1">
        {ROWS.map(({ keys, what }) => (
          <div key={keys.join()} className="flex min-h-12 items-center justify-between gap-4">
            <dt className="text-body">{what}</dt>
            <dd className="flex gap-1.5">
              {keys.map((k) => (
                <kbd
                  key={k}
                  className="grid h-7 min-w-7 place-items-center rounded-md border border-line-strong bg-surface-2 px-2 font-sans text-meta text-foreground"
                >
                  {k}
                </kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </Modal>
  )
}
