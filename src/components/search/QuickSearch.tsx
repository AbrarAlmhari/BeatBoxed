import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, PenLine, Search, Settings } from 'lucide-react'
import { Artwork } from '@/components/feed/Artwork'
import { BeatieImage } from '@/components/beatie/BeatieImage'
import { PersonAvatar } from '@/components/conversations/PersonAvatar'
import { Modal } from '@/components/ui/Modal'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { useAuth } from '@/lib/auth'
import { quickSearch, type QuickResults } from '@/lib/catalog'
import { cn } from '@/lib/cn'
import { useCreate } from '@/lib/create'
import { logWarn } from '@/lib/log'
import { NAV_ITEMS } from '@/lib/nav'

type Option = { id: string; group: string; icon: ReactNode; label: string; detail?: string; run: () => void }

/**
 * Ctrl K (or /): jump to a song, artist, person or page from anywhere.
 * Looks only through what Beatboxed already has, so it answers as you type
 * and never uses the Spotify quota; "See all results" goes on to Explore,
 * which does look further.
 *
 * Focus stays in the box; the arrows move the highlight (a combobox).
 */
export function QuickSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="quick-search-title"
      initialFocus={input}
      className="overflow-hidden sm:mb-[18vh] sm:max-w-xl"
    >
      <h2 id="quick-search-title" className="sr-only">
        Quick search
      </h2>
      <Panel inputRef={input} onClose={onClose} />
    </Modal>
  )
}

/** Mounted only while open, so each opening starts empty. */
function Panel({ inputRef, onClose }: { inputRef: React.RefObject<HTMLInputElement | null>; onClose: () => void }) {
  const navigate = useNavigate()
  const create = useCreate()
  const { user } = useAuth()
  const [text, setText] = useState('')
  const query = useDebouncedValue(text.trim(), 150)
  const [found, setFound] = useState<{ query: string; results: QuickResults } | null>(null)
  const [failed, setFailed] = useState(false)
  const [active, setActive] = useState(0)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setFailed(false)
    if (!query) return setFound(null)
    let cancelled = false
    quickSearch(query, user?.id)
      .then((results) => !cancelled && setFound({ query, results }))
      .catch((err: unknown) => {
        logWarn('quick-search', 'search failed', { error: err })
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [query, user?.id])

  const options = useMemo<Option[]>(() => {
    const go = (to: string) => () => {
      navigate(to)
      onClose()
    }
    const pages: Option[] = [
      ...NAV_ITEMS.map(({ label, to, icon: Icon }) => ({
        id: `page-${label}`, group: 'Go to', label, run: go(to), icon: <Icon className="size-5" strokeWidth={1.75} />,
      })),
      { id: 'page-notifications', group: 'Go to', label: 'Notifications', run: go('/notifications'), icon: <Bell className="size-5" strokeWidth={1.75} /> },
      { id: 'page-settings', group: 'Go to', label: 'Settings', run: go('/settings'), icon: <Settings className="size-5" strokeWidth={1.75} /> },
    ]
    const actions: Option[] = [
      {
        id: 'do-review', group: 'Do', label: 'Write a review', icon: <PenLine className="size-5" strokeWidth={1.75} />,
        run: () => { onClose(); create.openComposer() },
      },
      {
        id: 'do-beatie', group: 'Do', label: 'Ask Beatie', icon: <BeatieImage mood="mark" size={22} />,
        run: () => { onClose(); create.openBeatie() },
      },
    ]
    const typed = text.trim()
    if (!typed) return [...actions, ...pages]

    const lower = typed.toLowerCase()
    const r = found?.results
    return [
      ...[...actions, ...pages].filter((o) => o.label.toLowerCase().startsWith(lower)),
      ...(r?.songs ?? []).map((s) => ({
        id: `song-${s.id}`, group: 'Songs', label: s.title, detail: s.artistName, run: go(`/song/${s.id}`),
        icon: <Artwork src={s.coverUrl} seed={s.id} className="size-9 rounded-thumb" />,
      })),
      ...(r?.artists ?? []).map((a) => ({
        id: `artist-${a.id}`, group: 'Artists', label: a.name, run: go(`/artist/${a.id}`),
        icon: <PersonAvatar name={a.name} url={a.imageUrl} className="size-9 text-meta" />,
      })),
      ...(r?.people ?? []).map((p) => {
        const name = p.displayName || p.username || 'Listener'
        return {
          id: `person-${p.id}`, group: 'People', label: name, detail: p.username ? `@${p.username}` : undefined, run: go(`/profile/${p.id}`),
          icon: <PersonAvatar name={name} url={p.avatarUrl} className="size-9 text-meta" />,
        }
      }),
      {
        id: 'all', group: 'More', label: `See all results for “${typed}”`, run: go(`/explore?q=${encodeURIComponent(typed)}`),
        icon: <Search className="size-5" strokeWidth={1.75} />,
      },
    ]
  }, [text, found, navigate, onClose, create])

  // New results: back to the first one.
  useEffect(() => setActive(0), [text, found])
  const at = Math.min(active, options.length - 1)
  const searching = text.trim() !== '' && !failed && found?.query !== text.trim()

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [at])

  function onKeyDown(e: KeyboardEvent) {
    // Enter that only finishes a word in an input method isn't a choice.
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown') setActive((at + 1) % options.length)
    else if (e.key === 'ArrowUp') setActive((at - 1 + options.length) % options.length)
    else if (e.key === 'Enter') {
      // Typed faster than the search: Enter means what was typed, not an
      // older result still on screen.
      if (searching) options[options.length - 1].run()
      else options[at]?.run()
    } else return
    e.preventDefault()
  }

  const groups = [...new Set(options.map((o) => o.group))]

  return (
    <>
      <div className="flex items-center gap-3 border-b border-line px-4">
        <Search className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label="Search songs, artists and people"
          aria-expanded="true"
          aria-controls="quick-search-list"
          aria-activedescendant={options[at] ? `qs-${options[at].id}` : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          dir="auto"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search songs, artists and people"
          className="h-14 min-w-0 flex-1 bg-transparent text-[16px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:shadow-none"
        />
        <kbd className="hidden rounded-md border border-line-strong px-1.5 py-0.5 font-sans text-[11px] text-muted-foreground sm:block">Esc</kbd>
      </div>
      {failed && (
        <p role="alert" className="px-4 pt-3 text-secondary text-danger">
          Couldn't search. Check your connection and try again.
        </p>
      )}
      <div
        ref={list}
        id="quick-search-list"
        role="listbox"
        aria-label="Results"
        aria-busy={searching}
        className="max-h-[min(440px,60vh)] overflow-y-auto overscroll-contain p-2"
      >
        {groups.map((group) => (
          <div key={group} role="group" aria-label={group} className="pb-1">
            <p aria-hidden className="px-3 pb-1 pt-2 text-meta text-muted-foreground">
              {group}
            </p>
            {options.map((o, i) =>
              o.group !== group ? null : (
                <div
                  key={o.id}
                  id={`qs-${o.id}`}
                  role="option"
                  aria-selected={i === at}
                  onPointerMove={() => i !== at && setActive(i)}
                  onClick={o.run}
                  className={cn(
                    'flex min-h-12 cursor-pointer items-center gap-3 rounded-inset px-3 py-1.5',
                    i === at ? 'bg-primary/20 text-foreground' : 'text-foreground/90'
                  )}
                >
                  <span aria-hidden className="grid size-9 shrink-0 place-items-center text-muted-foreground">
                    {o.icon}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span dir="auto" className="truncate text-body font-medium">
                      {o.label}
                    </span>
                    {o.detail && (
                      <span dir="auto" className="truncate text-meta text-muted-foreground">
                        {o.detail}
                      </span>
                    )}
                  </span>
                </div>
              )
            )}
          </div>
        ))}
      </div>
      <p className="hidden border-t border-line px-4 py-2.5 text-meta text-muted-foreground md:block">
        Press <kbd className="font-sans text-foreground">?</kbd> on any page to see every shortcut.
      </p>
    </>
  )
}
