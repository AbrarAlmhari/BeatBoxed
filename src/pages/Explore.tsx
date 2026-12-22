import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { MicVocal, Search, X } from 'lucide-react'
import { cardClass } from '@/components/ui/Card'
import { Chip } from '@/components/ui/Chip'
import { EmptyState, emptySecondaryActionClass } from '@/components/ui/EmptyState'
import { PageGlow } from '@/components/ui/PageGlow'
import { SectionHeader } from '@/components/ui/SectionHeader'
import { StatusNote } from '@/components/ui/StatusNote'
import { MEDIA_GRID, SkeletonList, SkeletonMediaGrid } from '@/components/ui/Skeleton'
import { MediaCard } from '@/components/ui/MediaCard'
import { Rail, RailSkeleton } from '@/components/home/Rail'
import { ArtistResultCard } from '@/components/explore/ArtistResultCard'
import { LyricResultCard } from '@/components/explore/LyricResultCard'
import { PersonCard } from '@/components/people/PersonCard'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { useAuth } from '@/lib/auth'
import { cn } from '@/lib/cn'
import { usePlayer } from '@/lib/player'
import {
  getExploreRails,
  getFollowStates,
  getRecentlyViewedRail,
  popularSearches,
  searchCatalog,
  searchEverything,
  type ExploreRails,
} from '@/lib/catalog'
import type {
  FollowState,
  LyricMatch,
  UnifiedResults,
} from '@/lib/types'
import { FilterButton } from '@/components/ui/FilterButton'
import { logError, logWarn } from '@/lib/log'

/** Router state set by the Home search button; see src/pages/Home.tsx. */
type ExploreNavState = { autoFocus?: boolean } | null

/** `all` is the default — nobody should pick a type before they can search. */
type Filter = 'all' | 'songs' | 'artists' | 'people' | 'lyrics'

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'songs', label: 'Songs' },
  { value: 'artists', label: 'Artists' },
  { value: 'people', label: 'People' },
  { value: 'lyrics', label: 'Lyrics' },
]

/** How many of each section show before "See all". */
const PREVIEW = 4

export default function Explore() {
  const { user } = useAuth()
  const player = usePlayer()
  const inputRef = useRef<HTMLInputElement>(null)
  const location = useLocation()
  const navigate = useNavigate()

  /**
   * Search state lives in the URL, not just in component state. Going back to
   * Explore from a song then restores the search instead of landing on a
   * blank page, and a search is shareable.
   */
  const [searchParams, setSearchParams] = useSearchParams()
  const urlQuery = searchParams.get('q') ?? ''
  /**
   * What's in the box. Kept here as well as in the address, because the
   * router updates the address a moment later, and a box that showed only
   * the address dropped letters when someone typed quickly.
   */
  const [query, setText] = useState(urlQuery)
  /** What the box has sent to the address and not seen arrive yet. */
  const sent = useRef<string[]>([])
  useEffect(() => {
    const i = sent.current.lastIndexOf(urlQuery)
    if (i >= 0) {
      // Our own typing arriving, maybe a letter or two late: leave the box be.
      sent.current = sent.current.slice(i + 1)
      return
    }
    // Back, Forward or a link changed it: the box follows.
    sent.current = []
    setText(urlQuery)
  }, [urlQuery])
  const filter = (searchParams.get('filter') as Filter | null) ?? 'all'

  function patchParams(patch: Record<string, string | null>) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        for (const [k, v] of Object.entries(patch)) {
          if (v === null || v === '') next.delete(k)
          else next.set(k, v)
        }
        return next
      },
      // Typing shouldn't stack a history entry per keystroke — that would
      // make one back tap walk through every character typed.
      { replace: true }
    )
  }

  // An empty search box also puts the filter back to All: the chips only
  // filter search results, and they're hidden until there's a search.
  const setQuery = (v: string) => {
    setText(v)
    const q = v.trim() ? v : ''
    if (q !== urlQuery || sent.current.length > 0) sent.current.push(q)
    patchParams(q ? { q } : { q: null, filter: null })
  }
  const setFilter = (v: Filter) => patchParams({ filter: v === 'all' ? null : v })

  const debouncedQuery = useDebouncedValue(query, 250)
  const [rails, setRails] = useState<ExploreRails | null>(null)
  const [railsError, setRailsError] = useState(false)
  const [railsAttempt, setRailsAttempt] = useState(0)
  const [followStates, setFollowStates] = useState<Map<string, FollowState>>(
    new Map()
  )

  const [results, setResults] = useState<UnifiedResults | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  // Lyrics are opt-in: one Edge Function call per candidate song is far too
  // slow to fire on every keystroke.
  const [lyrics, setLyrics] = useState<LyricMatch[] | null>(null)
  const [lyricsLoading, setLyricsLoading] = useState(false)

  /**
   * The browse view's song rails, moved here from Home when Home became the
   * review feed. Loaded once per visit; Recently Viewed refreshes on its own
   * below when a play is recorded.
   */
  useEffect(() => {
    let cancelled = false
    setRails(null)
    setRailsError(false)
    getExploreRails(user?.id)
      .then((r) => {
        if (!cancelled) setRails(r)
      })
      .catch((err: unknown) => {
        logError('explore', 'explore rails failed', { error: err })
        if (!cancelled) setRailsError(true)
      })
    return () => {
      cancelled = true
    }
  }, [user?.id, railsAttempt])

  /**
   * Playing something from a rail should show up in Recently Viewed without
   * a reload. Only that rail is refetched — the others haven't changed.
   */
  const seenHistory = useRef(player.historyVersion)
  useEffect(() => {
    // Plays from before this mount are already in the initial load.
    if (!user || player.historyVersion === seenHistory.current) return
    seenHistory.current = player.historyVersion
    let cancelled = false
    getRecentlyViewedRail(user.id)
      .then((songs) => {
        if (!cancelled) setRails((r) => (r ? { ...r, recentlyViewed: songs } : r))
      })
      .catch((err: unknown) => {
        logError('explore', 'could not refresh recently viewed', { error: err })
      })
    return () => {
      cancelled = true
    }
  }, [player.historyVersion, user])

  useEffect(() => {
    let current = true
    setSearching(true)
    setError(null)
    setExpanded(new Set())
    setLyrics(null)
    // An empty box browses: no search, and nothing left over to show under
    // the first words typed.
    if (!debouncedQuery.trim()) {
      setResults(null)
      setSearching(false)
      return
    }

    searchEverything(debouncedQuery, null, user?.id)
      .then(async (r) => {
        if (!current) return
        setResults(r)
        if (user && r.people.length > 0) {
          try {
            setFollowStates(
              await getFollowStates(user.id, r.people.map((p) => p.id))
            )
          } catch (err) {
            logWarn('explore', 'follow states failed', { error: err })
          }
        }
      })
      .catch((err: unknown) => {
        if (!current) return
        logError('explore', 'search failed', { error: err })
        setError('Search failed. Check your connection and try again.')
      })
      .finally(() => {
        if (current) setSearching(false)
      })

    return () => {
      current = false
    }
  }, [debouncedQuery, user])

  // Lyrics run only when asked for — chip selected, or the explicit row tapped.
  useEffect(() => {
    if (filter !== 'lyrics' || !debouncedQuery.trim() || lyrics) return
    let current = true
    setLyricsLoading(true)
    searchCatalog(debouncedQuery, 'lyrics', null)
      .then((r) => {
        if (current && r.mode === 'lyrics') setLyrics(r.lyrics)
      })
      .catch((err) => {
        logError('explore', 'lyrics search failed', { error: err })
        if (current) setLyrics([])
      })
      .finally(() => {
        if (current) setLyricsLoading(false)
      })
    return () => {
      current = false
    }
  }, [filter, debouncedQuery, lyrics])

  useEffect(() => {
    const state = location.state as ExploreNavState
    if (!state?.autoFocus) return
    inputRef.current?.focus()
    // Drop the flag so back/forward onto this entry doesn't steal focus again.
    // Keep the search params: pathname alone would wipe an in-progress query.
    navigate(location.pathname + location.search, { replace: true, state: null })
  }, [location, navigate])

  const isBrowsing = debouncedQuery.trim() === ''
  /** Text in the box (or ?q= in the address): the filters show. */
  const hasSearch = query.trim() !== ''
  const show = (section: Filter) => filter === 'all' || filter === section
  const sliceFor = (key: string, items: unknown[]) =>
    expanded.has(key) ? items.length : PREVIEW

  const total =
    (results?.songs.length ?? 0) +
    (results?.artists.length ?? 0) +
    (results?.people.length ?? 0)

  return (
    <div className="relative isolate flex flex-col gap-8">
      <PageGlow strength="soft" />
      <div className="flex flex-col gap-4">
        <h1 className="text-page-title max-md:sr-only">Explore</h1>

        <div className="flex items-stretch">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 size-[18px] -translate-y-1/2 text-muted-foreground"
            strokeWidth={1.75}
            aria-hidden
          />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search songs, artists, people, or lyrics..."
            aria-label="Search"
            className="h-12 w-full rounded-tile border border-line-strong bg-surface py-0 pl-11 pr-11 text-body [&::-webkit-search-cancel-button]:appearance-none text-foreground transition-colors duration-200 ease-soft placeholder:text-muted-foreground/70 hover:border-white/20 focus:border-[#a78bfa] focus:outline-none focus:ring-2 focus:ring-primary/25"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('')
                inputRef.current?.focus()
              }}
              aria-label="Clear search"
              className="absolute right-0 top-0 grid h-full w-11 place-items-center rounded-r-button text-muted-foreground transition-colors duration-200 hover:text-foreground"
            >
              <X className="size-[18px]" strokeWidth={1.75} />
            </button>
          )}
        </div>

        {/* The types only filter search results, so the button appears with a
            search and goes with it, sliding in so the box shrinks smoothly. */}
        <div
          data-search-filters
          inert={!hasSearch}
          aria-hidden={!hasSearch}
          className={cn(
            'flex transition-[max-width,opacity,margin] duration-200 ease-soft motion-reduce:transition-none',
            hasSearch ? 'ml-2 max-w-40 opacity-100' : 'ml-0 max-w-0 overflow-hidden opacity-0'
          )}
        >
          <FilterButton
            title="Filter results"
            face="value"
            className="flex"
            buttonClassName="h-full"
            sections={[
              {
                title: 'Show',
                options: FILTERS,
                value: filter,
                defaultValue: 'all',
                onChange: (v) => setFilter(v as Filter),
              },
            ]}
          />
        </div>
        </div>

      </div>

      {isBrowsing ? (
        <>
          {railsError ? (
            <EmptyState
              face="sad"
              tone="error"
              title="Couldn't load songs to browse."
              action={
                <button
                  type="button"
                  onClick={() => setRailsAttempt((n) => n + 1)}
                  className={emptySecondaryActionClass}
                >
                  Retry
                </button>
              }
            />
          ) : rails === null ? (
            <>
              {/* No Recently Viewed skeleton: we don't know yet whether this
                  user has any history, and a rail that appears then vanishes
                  is worse than one that arrives a moment late. */}
              <RailSkeleton title="Trending" />
              <RailSkeleton title="For You" />
            </>
          ) : (
            <>
              <Rail
                title="Trending"
                ranked
                songs={rails.trending}
                seeAllTo="/explore/trending"
                emptyMessage="No reviews yet. Be the first to rate a song."
              />
              <Rail
                title="For You"
                songs={rails.forYou}
                seeAllTo="/explore/for-you"
                emptyMessage="Follow a few artists and we'll pick songs for you."
              />
              {/* Hidden entirely with no history, rather than an empty row. */}
              {rails.recentlyViewed.length > 0 && (
                <Rail
                  title="Recently viewed"
                  songs={rails.recentlyViewed}
                  seeAllTo="/explore/recent"
                  emptyMessage=""
                />
              )}
            </>
          )}

          <section className="flex flex-col gap-4">
            <SectionHeader title="Popular searches" />
            <div className="flex flex-wrap gap-2">
              {popularSearches.map((term) => (
                <Chip
                  key={term}
                  active={false}
                  onClick={() => {
                    setQuery(term)
                    inputRef.current?.focus()
                  }}
                >
                  {term}
                </Chip>
              ))}
            </div>
          </section>
        </>
      ) : error ? (
        <EmptyState face="sad" tone="error" title={error} />
      ) : (
        <div className="flex flex-col gap-8">
          {results?.warning && <StatusNote>{results.warning}</StatusNote>}

          {searching && !results && (
            <div role="status" className="flex flex-col gap-4">
              <span className="sr-only">Searching…</span>
              <SkeletonMediaGrid count={4} />
            </div>
          )}

          {show('songs') && results && results.songs.length > 0 && (
            <Section
              title="Songs"
              count={results.songs.length}
              shown={sliceFor('songs', results.songs)}
              onSeeAll={() => setExpanded((p) => new Set(p).add('songs'))}
            >
              <div className={MEDIA_GRID}>
                {results.songs
                  .slice(0, sliceFor('songs', results.songs))
                  .map((song, i) => (
                    <MediaCard
                      key={song.id}
                      to={`/song/${song.id}`}
                      onPlay={() =>
                        player.current?.id === song.id
                          ? player.toggle()
                          : player.playQueue(results.songs, i)
                      }
                      isCurrent={player.current?.id === song.id}
                      isPlaying={player.current?.id === song.id && player.isPlaying}
                      isLoading={player.current?.id === song.id && player.loading}
                      title={song.title}
                      subtitle={song.artistName}
                      coverUrl={song.coverUrl}
                      ratingAvg={song.ratingAvg}
                      reviewCount={song.reviewCount}
                      tint={
                        results.songs.length > 1
                          ? i / (results.songs.length - 1)
                          : 0.5
                      }
                    />
                  ))}
              </div>
            </Section>
          )}

          {show('artists') && results && results.artists.length > 0 && (
            <Section
              title="Artists"
              count={results.artists.length}
              shown={sliceFor('artists', results.artists)}
              onSeeAll={() => setExpanded((p) => new Set(p).add('artists'))}
            >
              <div className="flex flex-col gap-3">
                {results.artists
                  .slice(0, sliceFor('artists', results.artists))
                  .map((artist) => (
                    <ArtistResultCard key={artist.id} artist={artist} />
                  ))}
              </div>
            </Section>
          )}

          {show('people') && results && results.people.length > 0 && (
            <Section
              title="People"
              count={results.people.length}
              shown={sliceFor('people', results.people)}
              onSeeAll={() => setExpanded((p) => new Set(p).add('people'))}
            >
              <div className="flex flex-col gap-3">
                {results.people
                  .slice(0, sliceFor('people', results.people))
                  .map((person) => (
                    <PersonCard
                      key={person.id}
                      person={person}
                      state={followStates.get(person.id) ?? 'none'}
                      onStateChange={(next) =>
                        setFollowStates((prev) =>
                          new Map(prev).set(person.id, next)
                        )
                      }
                    />
                  ))}
              </div>
            </Section>
          )}

          {/* Lyrics: a tap away in All, automatic once the chip is selected. */}
          {filter === 'all' && debouncedQuery.trim() && (
            <button
              type="button"
              onClick={() => setFilter('lyrics')}
              className={cn(cardClass({ padding: 'none', interactive: true }), 'flex items-center gap-2.5 px-5 py-4 text-left')}
            >
              <MicVocal className="size-[18px] shrink-0 text-primary" strokeWidth={1.75} />
              <span className="text-button text-foreground">
                Search lyrics for “{debouncedQuery.trim()}”
              </span>
            </button>
          )}

          {filter === 'lyrics' && (
            <section className="flex flex-col gap-4">
              <SectionHeader title="Lyrics" />
              {lyricsLoading ? (
                <div role="status" className="flex flex-col gap-3">
                  <p className="px-1 text-secondary text-muted-foreground">
                    Searching lyrics… this one takes a moment.
                  </p>
                  <SkeletonList rows={3} />
                </div>
              ) : !lyrics || lyrics.length === 0 ? (
                <EmptyState
                  face="thinking-sticker"
                  title="No lyric matches"
                  detail={`Nothing in the lyrics we have for “${debouncedQuery.trim()}”.`}
                />
              ) : (
                <div className="flex flex-col gap-3">
                  {lyrics.map((m) => (
                    <LyricResultCard key={`${m.songId}-${m.line}`} match={m} />
                  ))}
                </div>
              )}
            </section>
          )}

          {!searching && results && total === 0 && filter !== 'lyrics' && (
            <EmptyState
              face="thinking-sticker"
              title="No matches"
              detail={
                <>
                  Nothing here for {debouncedQuery ? `“${debouncedQuery}”` : 'that filter'}. Try a
                  different spelling, or search the lyrics instead.
                </>
              }
            />
          )}
        </div>
      )}
    </div>
  )
}

function Section({
  title,
  count,
  shown,
  onSeeAll,
  children,
}: {
  title: string
  count: number
  shown: number
  onSeeAll: () => void
  children: React.ReactNode
}) {
  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title={
          <>
            {title} <span className="font-sans text-secondary tabular-nums text-muted-foreground">({count})</span>
          </>
        }
        seeAll={shown < count ? { onClick: onSeeAll } : undefined}
      />
      {children}
    </section>
  )
}
