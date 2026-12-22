import { useEffect, useRef } from 'react'

/** Somewhere a key press already means something: typing, or a control. */
function isBusy(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || Boolean(target.closest('input, textarea, select, button, a, [role="tab"], [role="slider"]'))
}

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || t.matches('input, textarea, select'))

/**
 * The app's keyboard shortcuts: Ctrl K or ⌘K (also /) for quick search, N
 * for a new review, ? for the list of them, and Space to play or pause
 * while a song is loaded. None of them act while a
 * dialog is open, and the plain keys not while typing or on a control.
 */
export function useShortcuts(on: { search: () => void; write: () => void; help: () => void; playPause: (() => void) | null }) {
  const latest = useRef(on)
  latest.current = on
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || document.querySelector('[role="dialog"]')) return
      const combo = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k'
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey
      if (combo || (plain && e.key === '/' && !isTyping(e.target))) {
        e.preventDefault()
        latest.current.search()
      } else if (plain && !e.shiftKey && e.key.toLowerCase() === 'n' && !isTyping(e.target)) {
        e.preventDefault()
        latest.current.write()
      } else if (plain && e.key === '?' && !isTyping(e.target)) {
        e.preventDefault()
        latest.current.help()
      } else if (plain && e.key === ' ' && !isBusy(e.target) && latest.current.playPause) {
        e.preventDefault()
        latest.current.playPause()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
