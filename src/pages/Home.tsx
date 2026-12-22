import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { PenLine } from 'lucide-react'
import { FeedCard, reviewListClass } from '@/components/feed/FeedCard'
import { CheckinCard } from '@/components/mood/CheckinCard'
import { SongOfTheWeekFull, SongOfTheWeekMini } from '@/components/mood/SongOfTheWeek'
import { AskBeatiePill, BeatieHello, useBeatieHello } from '@/components/beatie/AskBeatiePill'
import { BeatieImage } from '@/components/beatie/BeatieImage'
import { HomeAside } from '@/components/home/HomeAside'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { PersonCard } from '@/components/people/PersonCard'
import { RecapCard } from '@/components/home/RecapCard'
import { WelcomeCard } from '@/components/onboarding/WelcomeCard'
import { useOnboarding } from '@/lib/onboardingContext'
import { Card, cardClass } from '@/components/ui/Card'
import { EmptyState, emptyActionClass, emptySecondaryActionClass } from '@/components/ui/EmptyState'
import { PageGlow } from '@/components/ui/PageGlow'
import { Skeleton, SkeletonList } from '@/components/ui/Skeleton'
import { useStuck } from '@/components/ui/Tabs'
import { useWideLayout } from '@/lib/conversations'
import { useAuth } from '@/lib/auth'
import { useCreate } from '@/lib/create'
import { useProfile } from '@/hooks/useProfile'
import { useToast } from '@/lib/toast'
import { useSongOfTheWeek } from '@/lib/songOfTheWeek'
import { prefersReducedMotion, scrollToTop } from '@/lib/scroll'
import {
  getFeedPage,
  getSuggestedReviewers,
  type FeedCursor,
  type FeedReview,
  type FeedTab,
  type SuggestedReviewer,
  FEED_MIN_BODY_CHARS,
  feedLength,
} from '@/lib/feed'
import { cn } from '@/lib/cn'
import { markReviewsSeen } from '@/lib/seenReviews'
import { readFeedCache, saveFeedAnchor, saveFeedCache, updateCachedReview, type CachedTab } from '@/lib/feedCache'
import { logError } from '@/lib/log'

/**
 * Home is the review feed: what people are saying about music, not a place
 * to browse it (the song rails moved to Explore).
 *
 *   For You    public reviews plus people you follow, ranked (feed_for_you)
 *   Following  people you follow, plus your own, newest first
 *
 * Both only list reviews with FEED_MIN_BODY_CHARS of written text, and both are
 * filtered for privacy in the database; nothing here decides who may see what.
 */

type TabState = {
  items: FeedReview[]
  next: FeedCursor | null
  status: 'idle' | 'loading' | 'ready' | 'error'
  loadingMore: boolean
  moreError: boolean
  /** When the first page loaded, for the in-memory cache (feedCache.ts). */
  loadedAt: number | null
}

const EMPTY: TabState = {
  items: [],
  next: null,
  status: 'idle',
  loadingMore: false,
  moreError: false,
  loadedAt: null,
}

/** A tab kept from the last visit, or a fresh one. */
function fromCache(cached: CachedTab | undefined): TabState {
  if (!cached) return EMPTY
  return { ...EMPTY, items: cached.items, next: cached.next, status: 'ready', loadedAt: cached.loadedAt }
}

const TABS: { id: FeedTab; label: string }[] = [
  { id: 'for-you', label: 'For You' },
  { id: 'following', label: 'Following' },
]

export default function Home() {
  const { user } = useAuth()
  const { profile, displayName } = useProfile()
  const toast = useToast()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const tab: FeedTab = params.get('tab') === 'following' ? 'following' : 'for-you'
  const location = useLocation()
  const { tourOpen, setTourOpen } = useOnboarding()

  // /?tour=1 (setup's "Show me around", Settings' "Replay tour") starts the tour.
  useEffect(() => {
    if (params.get('tour') !== '1') return
    setTourOpen(true)
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev)
        p.delete('tour')
        return p
      },
      { replace: true }
    )
  }, [params, setParams, setTourOpen])

  // Skipping the tour at the end of setup lands here: say so once.
  useEffect(() => {
    if (!(location.state as { tourEnded?: boolean } | null)?.tourEnded) return
    toast.show({ beatie: true, lead: "You're ready!", message: 'Replay the tour anytime from Settings.' })
    navigate(location.pathname + location.search, { replace: true, state: null })
  }, [location, navigate, toast])

  // Coming back to Home within a few minutes shows the same posts at the same
  // place, from memory, instead of loading again (feedCache.ts).
  const [cache] = useState(() => (user ? readFeedCache(user.id) : null))
  const [tabs, setTabs] = useState<Record<FeedTab, TabState>>(() => ({
    'for-you': fromCache(cache?.tabs['for-you']),
    following: fromCache(cache?.tabs.following),
  }))
  /**
   * Reviews posted from here this visit, shown at the top of both tabs right
   * away rather than waiting for a refetch to place them. For You never lists
   * your own reviews, so after a reload yours stays on Following only.
   */
  const [pinned, setPinned] = useState<FeedReview[]>(() => cache?.pinned ?? [])
  const [highlightId, setHighlightId] = useState<string | null>(null)
  const create = useCreate()
  const wide = useWideLayout()
  /** Room beside the feed for Trending and people to follow. */
  const roomy = useMediaQuery('(min-width: 1280px)')
  const hello = useBeatieHello()

  /* Song of the week: full at the top, or folded into the tab row. */
  const sotw = useSongOfTheWeek()
  const row = useRef<HTMLDivElement>(null)
  const rowStuck = useStuck(row, true)
  const bigRecord = useRef<HTMLSpanElement>(null)
  const miniRecord = useRef<HTMLButtonElement>(null)
  /** How the last fold happened, for its animation and to keep the reader's place. */
  const foldMotion = useRef<
    { kind: 'arrow'; from: DOMRect } | { kind: 'scroll'; anchor: HTMLElement; top: number } | null
  >(null)
  const { fold: foldWeek } = sotw

  function foldWithArrow() {
    const from = bigRecord.current?.getBoundingClientRect()
    foldMotion.current = from ? { kind: 'arrow', from } : null
    foldWeek()
  }

  function openWeek() {
    sotw.unfold()
    scrollToTop()
  }

  // Scrolling past the 3rd review folds it.
  const canFold = Boolean(sotw.week) && !sotw.folded
  /** The week whose arrival was checked against where the person already is. */
  const checkedOnArrival = useRef<string | null>(null)
  const weekStart = sotw.week?.weekStart ?? null
  useEffect(() => {
    const justArrived = checkedOnArrival.current !== weekStart
    checkedOnArrival.current = weekStart
    if (!canFold) return
    let frame = 0
    const check = () => {
      frame = 0
      const third = document.querySelector<HTMLElement>('[data-feed-index="2"]')
      const bar = row.current
      if (!third || !bar) return
      const rect = third.getBoundingClientRect()
      if (rect.bottom < bar.getBoundingClientRect().bottom) {
        foldMotion.current = { kind: 'scroll', anchor: third, top: rect.top }
        foldWeek()
      }
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(check)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    // Also once when the week first arrives: it can land after the person
    // already scrolled. Not after unfolding, which scrolls back up itself.
    if (justArrived) onScroll()
    return () => {
      window.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [canFold, foldWeek, weekStart])

  // Right after folding, before the screen is drawn: keep the reader's
  // place (the full view above them is gone), then send the record into
  // its spot.
  useLayoutEffect(() => {
    const motion = foldMotion.current
    if (!sotw.folded || !motion) return
    foldMotion.current = null
    if (motion.kind === 'scroll') {
      const shift = motion.anchor.getBoundingClientRect().top - motion.top
      if (shift) window.scrollBy(0, shift)
    }
    const mini = miniRecord.current
    if (!mini || prefersReducedMotion() || typeof mini.animate !== 'function') return
    const easing = 'cubic-bezier(0.2, 0.8, 0.2, 1)'
    if (motion.kind === 'arrow') {
      // The big record shrinks and slides up into the small one's place.
      const to = mini.getBoundingClientRect()
      const dx = motion.from.left + motion.from.width / 2 - (to.left + to.width / 2)
      const dy = motion.from.top + motion.from.height / 2 - (to.top + to.height / 2)
      const scale = motion.from.width / to.width
      mini.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${scale})` }, { transform: 'none' }], {
        duration: 350,
        easing,
      })
    } else {
      // The big one is already off screen: the small one slides up into place.
      mini.animate(
        [
          { transform: 'translateY(14px) scale(0.6)', opacity: 0 },
          { transform: 'none', opacity: 1 },
        ],
        { duration: 350, easing }
      )
    }
  }, [sotw.folded])

  const patch = useCallback((t: FeedTab, p: Partial<TabState>) => {
    setTabs((prev) => ({ ...prev, [t]: { ...prev[t], ...p } }))
  }, [])

  const loadFirst = useCallback(
    async (t: FeedTab) => {
      if (!user) return
      patch(t, { ...EMPTY, status: 'loading' })
      try {
        const page = await getFeedPage(t, user.id, null)
        patch(t, { items: page.items, next: page.next, status: 'ready', loadedAt: Date.now() })
      } catch (err) {
        logError('home', `${t} feed failed`, { error: err })
        patch(t, { status: 'error' })
      }
    },
    [user, patch]
  )

  // Each tab loads the first time it's shown, then keeps its place.
  useEffect(() => {
    if (tabs[tab].status === 'idle') void loadFirst(tab)
  }, [tab, tabs, loadFirst])

  const loadMore = useCallback(async () => {
    const state = tabs[tab]
    if (!user || !state.next || state.loadingMore) return
    patch(tab, { loadingMore: true, moreError: false })
    try {
      const page = await getFeedPage(tab, user.id, state.next)
      setTabs((prev) => {
        const cur = prev[tab]
        // A like landing mid-scroll can move a For You score across a page
        // boundary; never show the same review twice.
        const seen = new Set(cur.items.map((r) => r.id))
        return {
          ...prev,
          [tab]: {
            ...cur,
            items: [...cur.items, ...page.items.filter((r) => !seen.has(r.id))],
            next: page.next,
            loadingMore: false,
          },
        }
      })
    } catch (err) {
      logError('home', `${tab} feed page failed`, { error: err })
      patch(tab, { loadingMore: false, moreError: true })
    }
  }, [tabs, tab, user, patch])

  // More loads as the end of the list comes into view.
  const sentinel = useRef<HTMLDivElement>(null)
  const current = tabs[tab]
  useEffect(() => {
    const el = sentinel.current
    if (!el || !current.next || current.moreError) return
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore()
      },
      { rootMargin: '600px 0px' }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [current.next, current.moreError, loadMore])

  // Kept in memory as it changes, so leaving Home keeps what's loaded. Only
  // tabs that finished loading; one still loading starts over next time.
  useEffect(() => {
    if (!user) return
    const keep: Partial<Record<FeedTab, CachedTab>> = {}
    for (const t of TABS) {
      const s = tabs[t.id]
      if (s.status === 'ready' && s.loadedAt) keep[t.id] = { items: s.items, next: s.next, loadedAt: s.loadedAt }
    }
    saveFeedCache(user.id, keep, pinned)
  }, [user, tabs, pinned])

  // The reader's place: the first post at the top of the screen, under the
  // tab row, and how far down it sits. Kept by post rather than by pixels,
  // because the song of the week above the feed loads again on the way back.
  useEffect(() => {
    if (!user) return
    let frame = 0
    const note = () => {
      frame = 0
      if (window.scrollY <= 0) {
        saveFeedAnchor(user.id, null)
        return
      }
      const barBottom = row.current?.getBoundingClientRect().bottom ?? 0
      for (const el of document.querySelectorAll<HTMLElement>('[data-feed-review]')) {
        const rect = el.getBoundingClientRect()
        if (rect.bottom > barBottom && el.dataset.feedReview) {
          saveFeedAnchor(user.id, { tab, reviewId: el.dataset.feedReview, top: rect.top })
          return
        }
      }
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(note)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [user, tab])

  // Back at that place on return. Waits for the song of the week (it changes
  // the height above the feed), at most 1.5 s, then two frames so the page
  // has laid out and the shell's scroll-to-top on arrival has run.
  const restoreAnchor = useRef(cache?.anchor && cache.tabs[cache.anchor.tab] ? cache.anchor : null)
  const [waitedForWeek, setWaitedForWeek] = useState(false)
  useEffect(() => {
    if (!restoreAnchor.current) return
    const timer = window.setTimeout(() => setWaitedForWeek(true), 1500)
    return () => window.clearTimeout(timer)
  }, [])
  useEffect(() => {
    const anchor = restoreAnchor.current
    if (!anchor) return
    if (anchor.tab !== tab) {
      restoreAnchor.current = null
      return
    }
    if (sotw.week === undefined && !waitedForWeek) return
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        restoreAnchor.current = null
        const el = document.querySelector<HTMLElement>(`[data-feed-review="${CSS.escape(anchor.reviewId)}"]`)
        if (el) window.scrollBy(0, el.getBoundingClientRect().top - anchor.top)
      })
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
  }, [tab, sotw.week, waitedForWeek])

  // For You: cards scrolled up past the top of the screen are noted (on this
  // device only) so the next visit sinks them a little. One observer for the
  // tab, no scroll handler; cards are added to it as pages load (re-creating
  // it would drop what it hadn't reported yet), and notes are saved in
  // batches.
  const list = useRef<HTMLElement>(null)
  const seenObserver = useRef<IntersectionObserver | null>(null)
  useEffect(() => {
    if (!user || tab !== 'for-you' || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((entries) => {
      const passed: string[] = []
      for (const e of entries) {
        if (e.isIntersecting || e.boundingClientRect.bottom > (e.rootBounds?.top ?? 0)) continue
        const id = (e.target as HTMLElement).dataset.feedReview
        if (id) passed.push(id)
        io.unobserve(e.target)
      }
      markReviewsSeen(user.id, passed)
    })
    seenObserver.current = io
    return () => {
      io.disconnect()
      seenObserver.current = null
    }
  }, [user, tab])
  useEffect(() => {
    const io = seenObserver.current
    const root = list.current
    if (!io || !root) return
    // Keyed on the list, not its length: a reload can swap in new cards at the
    // same count, and those need observing too. Observing a card twice is a no-op.
    for (const el of root.querySelectorAll('[data-feed-review]')) io.observe(el)
  }, [user, tab, current.items])

  // The tab you're on: back to the top. The other one: opens at the top
  // of the page (song of the week and check-in in view).
  function setTab(next: FeedTab) {
    if (next === tab) {
      scrollToTop()
      return
    }
    setParams(next === 'for-you' ? {} : { tab: next }, { replace: true })
    scrollToTop({ instant: true })
  }

  function handlePosted(review: FeedReview) {
    // A rating with little or no text is saved to the song but doesn't
    // belong in the feed, so it isn't pinned there either.
    if (feedLength(review.body ?? '') < FEED_MIN_BODY_CHARS) {
      toast.show({
        message: 'Rating saved',
        actionLabel: 'View song',
        onAction: () => navigate(`/song/${review.song.id}`),
      })
      return
    }
    // Replace any earlier copy (an edit, or a re-post of the same song).
    const without = (list: FeedReview[]) =>
      list.filter((r) => r.id !== review.id && !(r.userId === review.userId && r.song.id === review.song.id))
    setPinned((prev) => [review, ...without(prev)])
    setTabs((prev) => ({
      'for-you': { ...prev['for-you'], items: without(prev['for-you'].items) },
      following: { ...prev.following, items: without(prev.following.items) },
    }))
    setHighlightId(review.id)
    window.scrollTo({ top: 0, behavior: 'smooth' })
    toast.show({
      message: 'Review posted',
      actionLabel: 'View song',
      onAction: () => navigate(`/song/${review.song.id}`),
    })
  }

  // While Home is open, a review posted from the shared composer (Create
  // or the row below) goes to the top of the feed.
  useEffect(() => {
    create.setPostedHandler(handlePosted)
  })
  useEffect(() => () => create.setPostedHandler(null), [create])

  function handleDeleted(review: FeedReview) {
    const drop = (list: FeedReview[]) => list.filter((r) => r.id !== review.id)
    setPinned(drop)
    setTabs((prev) => ({
      'for-you': { ...prev['for-you'], items: drop(prev['for-you'].items) },
      following: { ...prev.following, items: drop(prev.following.items) },
    }))
  }

  // The card shows its own like straight away; this keeps the list in memory
  // in step, so the like is still there after leaving Home and coming back.
  function handleLikeChange(review: FeedReview, liked: boolean, likeCount: number) {
    updateCachedReview(review.id, { likedByMe: liked, likeCount })
    const set = (list: FeedReview[]) =>
      list.map((r) => (r.id === review.id ? { ...r, likedByMe: liked, likeCount } : r))
    setPinned(set)
    setTabs((prev) => ({
      'for-you': { ...prev['for-you'], items: set(prev['for-you'].items) },
      following: { ...prev.following, items: set(prev.following.items) },
    }))
  }

  const pinnedIds = new Set(pinned.map((r) => r.id))
  const visible = [...pinned, ...current.items.filter((r) => !pinnedIds.has(r.id))]
  const avatarUrl = profile?.avatar_url ?? null

  return (
    // Full width, so the glow spreads past the feed column on desktop.
    <div className="relative isolate">
      <PageGlow strength="soft" />
    <div className={cn(roomy && 'mx-auto grid max-w-[1016px] grid-cols-[minmax(0,1fr)_304px] gap-10')}>
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 pb-4 md:gap-5">
      <h1 className="sr-only">Home</h1>

      {/* Stays under the top bar while the feed scrolls. Solid once stuck
          (also over the gap above it, behind the top bar, which is see-
          through on desktop), so posts don't show through; see-through
          before that, so it doesn't cut a band through the page's glow. */}
      <div
        ref={row}
        data-feed-tabs
        className={cn(
          'sticky top-[var(--topbar-h,68px)] z-10 -mx-4 px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8',
          rowStuck &&
            'bg-background before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-[var(--topbar-h,68px)] before:bg-background'
        )}
      >
        {/* The pill sits on the tab row's line but outside the tablist. */}
        <div className="flex min-h-[50px] items-center gap-2 py-2">
          <FeedChips value={tab} onChange={setTab} />
          <div className="flex-1" />
          {sotw.week && sotw.timer && sotw.folded && (
            <SongOfTheWeekMini ref={miniRecord} timer={sotw.timer} onOpen={openWeek} />
          )}
          {/* Phone: the mood questions behind a chip; Beatie is in the header. */}
          {!wide && <CheckinCard variant="sheet" />}
          {wide && (
            <AskBeatiePill
              onOpen={() => {
                hello.dismiss()
                create.openBeatie()
              }}
            />
          )}
        </div>
      </div>
      {/* Outside the sticky row, so it scrolls away instead of covering posts.
          Points at the pill on wide layouts; on phones Beatie is a header
          button instead (above the chip row), so there it's pinned under
          the header rather than here, where it would read as pointing at
          "Mood". */}
      {!tourOpen && <BeatieHello hello={hello} phone={!wide} />}

      {/* #10 and #9: the song of the week (unless folded into the tab
          row), then today's check-in (or its "Today" bar). On both tabs. */}
      {sotw.week && sotw.timer && !sotw.folded && (
        <SongOfTheWeekFull ref={bigRecord} week={sotw.week} timer={sotw.timer} onFold={foldWithArrow} />
      )}
      {wide && <CheckinCard />}

      <WelcomeCard />
      <RecapCard />

      {/* The way in to writing: looks like a field, opens the composer. */}
      <button
        type="button"
        onClick={() => create.openComposer()}
        aria-label="Write a review: what song is on your mind?"
        data-tour="composer"
        className={cn(cardClass({ interactive: true }), 'flex items-center gap-3 text-left max-md:hidden')}
      >
        {avatarUrl ? (
          <img src={avatarUrl} alt="" className="size-10 shrink-0 rounded-full object-cover" />
        ) : (
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface-2 text-card-title text-muted-foreground">
            {displayName.charAt(0).toUpperCase()}
          </span>
        )}
        <span className="flex-1 text-body text-muted-foreground">What song is on your mind?</span>
        <PenLine className="size-5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden />
      </button>

      <section
        data-tour="feed"
        role="tabpanel"
        id={`feed-panel-${tab}`}
        aria-labelledby={`feed-tab-${tab}`}
        // Busy until the first load has answered, including the render
        // before it starts, so nothing reads an empty tab as "no reviews".
        aria-busy={current.status === 'idle' || current.status === 'loading'}
        ref={list}
        className="flex flex-col gap-4"
      >
        {current.status === 'error' ? (
          <ErrorPanel
            message="Couldn't load the feed. Check your connection."
            onRetry={() => void loadFirst(tab)}
          />
        ) : current.status !== 'ready' && visible.length === 0 ? (
          <FeedSkeleton />
        ) : visible.length === 0 ? (
          tab === 'following' ? (
            <FollowingEmpty onFollowed={() => void loadFirst('following')} />
          ) : (
            <EmptyState
              face="happy-sticker"
              title="No takes yet"
              detail="Be the first: pick a song and say what you hear in it."
              action={
                <button type="button" onClick={() => create.openComposer()} className={emptyActionClass}>
                  Write a review
                </button>
              }
            />
          )
        ) : (
          <>
            <div className={reviewListClass}>
              {visible.map((r, i) => (
                // The first card is the tour's "This is your feed".
                <div
                  key={r.id}
                  data-tour={i === 0 ? 'feed-review' : undefined}
                  data-feed-index={i}
                  data-feed-review={r.id}
                >
                  <FeedCard
                    review={r}
                    highlight={r.id === highlightId}
                    onDeleted={handleDeleted}
                    onLikeChange={handleLikeChange}
                  />
                </div>
              ))}
            </div>

            <div ref={sentinel} aria-hidden className="h-px" />
            {current.loadingMore && (
              <div role="status">
                <span className="sr-only">Loading more…</span>
                <FeedSkeleton count={1} />
              </div>
            )}
            {current.moreError && (
              <ErrorPanel message="Couldn't load more." onRetry={() => void loadMore()} />
            )}
          </>
        )}
      </section>

    </div>
    {roomy && <HomeAside />}
    </div>
    </div>
  )
}

/**
 * For You and Following as chips: still a tablist (arrow keys move between
 * them), same ids as before so the panel stays labelled.
 */
function FeedChips({ value, onChange }: { value: FeedTab; onChange: (t: FeedTab) => void }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({})
  function onKey(e: React.KeyboardEvent) {
    const i = TABS.findIndex((t) => t.id === value)
    let next = -1
    if (e.key === 'ArrowRight') next = (i + 1) % TABS.length
    else if (e.key === 'ArrowLeft') next = (i - 1 + TABS.length) % TABS.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = TABS.length - 1
    if (next < 0) return
    e.preventDefault()
    onChange(TABS[next].id)
    refs.current[TABS[next].id]?.focus()
  }
  return (
    <div role="tablist" aria-label="Feed" onKeyDown={onKey} className="flex gap-2">
      {TABS.map((t) => {
        const active = t.id === value
        return (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[t.id] = el
            }}
            type="button"
            role="tab"
            id={`feed-tab-${t.id}`}
            aria-selected={active}
            aria-controls={`feed-panel-${t.id}`}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(t.id)}
            className={cn('chip-v3 tap-44 transition-colors duration-200 ease-soft', active ? 'chip-on' : 'hover:text-foreground')}
          >
            {t.label}
          </button>
        )
      })}
    </div>
  )
}

/** Review rows in outline: avatar, who wrote it, a few lines, the song chip. */
function FeedSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className={reviewListClass} aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex gap-3 px-4 py-3 sm:px-5">
          <Skeleton className="size-10 shrink-0 rounded-full" />
          <div className="flex flex-1 flex-col gap-2.5">
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-5/6" />
            <div className="flex items-center gap-2.5 rounded-inset border border-line p-1.5">
              <Skeleton className="size-10 rounded-thumb" />
              <div className="flex flex-1 flex-col gap-1.5">
                <Skeleton className="h-3 w-1/2" />
                <Skeleton className="h-2.5 w-1/3" />
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

function ErrorPanel({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <EmptyState
      face="sad"
      tone="error"
      compact
      title={message}
      action={
        <button type="button" onClick={onRetry} className={emptySecondaryActionClass}>
          Retry
        </button>
      }
    />
  )
}

/**
 * An empty Following tab is a starting point, not a dead end: a few public
 * accounts that review often, each a tap from being followed.
 */
function FollowingEmpty({ onFollowed }: { onFollowed: () => void }) {
  const [people, setPeople] = useState<SuggestedReviewer[] | null>(null)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    setError(false)
    getSuggestedReviewers(5)
      .then((p) => {
        if (!cancelled) setPeople(p)
      })
      .catch((err: unknown) => {
        logError('home', 'suggestions failed', { error: err })
        if (!cancelled) setError(true)
      })
    return () => {
      cancelled = true
    }
  }, [attempt])

  return (
    <Card padding="none" className="flex flex-col gap-4 p-5">
      <div className="flex flex-col items-center gap-3 py-2 text-center">
        <BeatieImage mood="happy" size={64} />
        <p className="text-card-title">Follow people to see their takes here</p>
      </div>

      {error ? (
        <ErrorPanel message="Couldn't load suggestions." onRetry={() => setAttempt((n) => n + 1)} />
      ) : people === null ? (
        <SkeletonList rows={2} />
      ) : (
        people.length > 0 && (
          <div className="flex flex-col gap-3">
            <p className="text-meta uppercase tracking-wide text-muted-foreground">
              People who review often
            </p>
            {people.map((p) => (
              <PersonCard
                key={p.id}
                person={p}
                state="none"
                onStateChange={(next) => {
                  // Following a public account is instant, so their reviews
                  // can show straight away.
                  if (next === 'following') onFollowed()
                }}
              />
            ))}
          </div>
        )
      )}

      <Link
        to="/explore?filter=people"
        className="inline-flex min-h-11 items-center self-center rounded-button px-3 text-button text-accent hover:text-foreground"
      >
        Find people
      </Link>
    </Card>
  )
}
