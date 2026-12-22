import { useEffect, useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

/** How far down each page in the history was, this visit. */
const positions = new Map<string, number>()

/** How long Back waits for a page to be tall enough again. */
const RESTORE_FOR_MS = 3000

/**
 * A new page opens at the top; Back and Forward return to where you were.
 * Pages load their content after they appear, so the place is tried again as
 * the page grows, until it fits, the person scrolls, or time is up.
 *
 * Home keeps its own place by post (feedCache.ts), so it's left out, and so
 * is a link to one review, which scrolls to it.
 */
export function useScrollMemory() {
  const { pathname, search, key } = useLocation()
  const type = useNavigationType()
  const currentKey = useRef(key)
  const lastPath = useRef<string | null>(null)

  useLayoutEffect(() => {
    // Read before anything scrolls: the outgoing page's place is already saved.
    currentKey.current = key
    if (lastPath.current === pathname) {
      // Same page, new entry (a tab or a search in the address).
      positions.set(key, window.scrollY)
      return
    }
    lastPath.current = pathname
    const target = positions.get(key) ?? 0
    window.scrollTo({ top: 0 })
    if (type !== 'POP' || target <= 0 || pathname === '/' || new URLSearchParams(search).has('review')) return

    let frame = 0
    const until = performance.now() + RESTORE_FOR_MS
    const stop = () => {
      cancelAnimationFrame(frame)
      for (const e of INTERRUPTS) window.removeEventListener(e, stop)
    }
    const attempt = () => {
      const room = document.documentElement.scrollHeight - window.innerHeight
      if (room >= target || performance.now() > until) {
        window.scrollTo({ top: Math.min(target, room) })
        stop()
        return
      }
      frame = requestAnimationFrame(attempt)
    }
    for (const e of INTERRUPTS) window.addEventListener(e, stop, { passive: true })
    frame = requestAnimationFrame(attempt)
    return stop
    // Only a change of page or history entry moves the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, key])

  useEffect(() => {
    const note = () => positions.set(currentKey.current, window.scrollY)
    window.addEventListener('scroll', note, { passive: true })
    return () => window.removeEventListener('scroll', note)
  }, [])
}

/** The person has taken over: stop moving the page for them. */
const INTERRUPTS = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const
