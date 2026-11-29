import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { cn } from '@/lib/cn'

export type TabItem<T extends string> = { id: T; label: ReactNode }

export const tabIdFor = (prefix: string, id: string) => `${prefix}-tab-${id}`
export const panelIdFor = (prefix: string, id: string) => `${prefix}-panel-${id}`

/**
 * Underlined tabs, 48px tall, the profile's look. A real tablist: arrow keys
 * move between tabs, Home and End jump, and only the selected tab is in the
 * Tab order.
 *
 * - `sticky` keeps the bar just under the top bar once scrolled past (see
 *   StickyBar).
 * - `underline` off leaves the line to a parent row (Home, where the Ask
 *   Beatie pill shares it).
 * - `fill` shares the width between tabs on phones; on desktop they sit
 *   left at their natural width.
 * - Pair with <TabPanel> using the same `idPrefix`.
 * - For a tab in the URL (?tab=), use useTabParam below.
 */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  idPrefix,
  sticky = false,
  fill = true,
  underline = true,
  className,
}: {
  tabs: TabItem<T>[]
  value: T
  onChange: (next: T) => void
  /** Names the tablist for screen readers. */
  label: string
  idPrefix: string
  sticky?: boolean
  fill?: boolean
  /** The line under the bar. Off when the parent row draws it. */
  underline?: boolean
  className?: string
}) {
  const refs = useRef<Partial<Record<string, HTMLButtonElement | null>>>({})

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const i = tabs.findIndex((t) => t.id === value)
    let next = -1
    if (e.key === 'ArrowRight') next = (i + 1) % tabs.length
    else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = tabs.length - 1
    if (next < 0) return
    e.preventDefault()
    const id = tabs[next].id
    onChange(id)
    refs.current[id]?.focus()
  }

  const Bar = sticky ? StickyBar : 'div'
  return (
    <Bar className={cn(STILL, underline && 'border-b border-line-strong', sticky && 'px-4 sm:px-6 lg:px-8', className)}>
      <div role="tablist" aria-label={label} onKeyDown={onKey} className="no-scrollbar flex overflow-x-auto md:gap-2">
        {tabs.map((t) => {
          const active = t.id === value
          return (
            <button
              key={t.id}
              ref={(el) => {
                refs.current[t.id] = el
              }}
              type="button"
              role="tab"
              id={tabIdFor(idPrefix, t.id)}
              aria-selected={active}
              aria-controls={panelIdFor(idPrefix, t.id)}
              tabIndex={active ? 0 : -1}
              onClick={() => onChange(t.id)}
              className={tabClass(active, fill)}
            >
              {t.label}
            </button>
          )
        })}
      </div>
    </Bar>
  )
}

/**
 * For bars that fit the screen: a sideways drag that starts on one does
 * nothing (no sway or bounce), while scrolling the page up and down from it,
 * and pinch zoom, still work.
 */
export const STILL = 'touch-pan-y touch-pinch-zoom'

/**
 * A bar that stays just under the app's top bar while the page scrolls (on
 * the profile, whose phone top bar is hidden, at the very top). Edge to edge,
 * so give it the page's side padding inside; solid only once stuck, so it
 * doesn't cut a band through the page's glow while it's still in place.
 */
export function StickyBar({ className, children }: { className?: string; children: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null)
  const stuck = useStuck(bar, true)
  // Its height, for anything that sticks just under it (the Stats tab's
  // time range).
  useEffect(() => {
    const el = bar.current
    if (!el) return
    const root = document.documentElement
    const publish = () => root.style.setProperty('--stickybar-h', `${el.offsetHeight}px`)
    publish()
    const ro = new ResizeObserver(publish)
    ro.observe(el)
    return () => {
      ro.disconnect()
      root.style.removeProperty('--stickybar-h')
    }
  }, [])
  return (
    <div
      ref={bar}
      className={cn(
        'sticky top-[var(--topbar-h,68px)] z-10 -mx-4 sm:-mx-6 lg:-mx-8',
        stuck && 'bg-background',
        className
      )}
    >
      {children}
    </div>
  )
}

/**
 * One underlined tab's look. Exported for bars that look like tabs but
 * aren't a tablist (the Song page's jump-to-section nav).
 */
export function tabClass(active: boolean, fill = true) {
  return cn(
    '-mb-px min-h-11 shrink-0 whitespace-nowrap border-b-2 text-[14.5px] transition-colors duration-200 ease-soft',
    fill ? 'flex-1 md:flex-none md:px-5' : 'px-4 md:px-5',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
    // The active tab is lit from its underline: a soft Primary glow rising
    // into the label.
    active
      ? 'border-primary font-bold text-foreground [text-shadow:0_0_14px_rgb(192_132_252/0.35)]'
      : 'border-transparent font-semibold text-tab-idle hover:text-foreground'
  )
}

/** True while a sticky element sits at its sticky offset (scrolled past). */
export function useStuck(ref: React.RefObject<HTMLElement | null>, enabled: boolean) {
  const [stuck, setStuck] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!enabled || !el) return
    let frame = 0
    const check = () => {
      frame = 0
      const top = parseFloat(getComputedStyle(el).top) || 0
      setStuck(window.scrollY > 0 && el.getBoundingClientRect().top <= top + 0.5)
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(check)
    }
    check()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [ref, enabled])
  return stuck
}

/**
 * The panel for the selected tab. Keyed on the tab, so switching replays the
 * page's entrance fade (off with reduced motion).
 */
export function TabPanel({
  idPrefix,
  value,
  className,
  children,
}: {
  idPrefix: string
  value: string
  className?: string
  children: ReactNode
}) {
  return (
    <div
      key={value}
      role="tabpanel"
      id={panelIdFor(idPrefix, value)}
      aria-labelledby={tabIdFor(idPrefix, value)}
      tabIndex={0}
      className={cn('animate-page-in focus-visible:outline-none motion-reduce:animate-none', className)}
    >
      {children}
    </div>
  )
}

/**
 * A tab kept in the URL (`?tab=`), so links and Back work. Changing tabs is
 * a history entry; other params are kept. The default tab has no param.
 */
export function useTabParam<T extends string>(ids: readonly T[], fallback: T, param = 'tab') {
  const [params, setParams] = useSearchParams()
  const raw = params.get(param)
  const value = ids.includes(raw as T) ? (raw as T) : fallback
  const set = useCallback(
    (next: T) =>
      setParams((prev) => {
        const p = new URLSearchParams(prev)
        if (next === fallback) p.delete(param)
        else p.set(param, next)
        return p
      }),
    [setParams, fallback, param]
  )
  return [value, set] as const
}

/**
 * A two- or three-way switch inside one view (Songs / Reviews, Artwork /
 * Lyrics): toggle buttons in a small card, not tabs.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  className,
}: {
  options: { id: T; label: ReactNode }[]
  value: T
  onChange: (next: T) => void
  label: string
  className?: string
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        'flex w-full max-w-xs gap-1 self-start rounded-card border border-line-strong bg-surface p-1',
        className
      )}
    >
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn(
            'min-h-11 flex-1 rounded-button text-button transition-colors duration-200 ease-soft',
            value === o.id
              ? 'border border-primary/60 bg-primary/15 text-foreground'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
