import { FEED_CACHE_MS } from './config'
import type { FeedCursor, FeedReview, FeedTab } from './feed'

/**
 * Home's feed, kept in memory while the person is elsewhere in the app, so
 * coming back shows the same posts at the same place instead of loading
 * For You again. Memory only: a page reload (or a phone's pull to refresh)
 * starts fresh, and so does another account signing in.
 */

export type CachedTab = {
  items: FeedReview[]
  next: FeedCursor | null
  /** When this tab's first page loaded; the tab is dropped FEED_CACHE_MS after. */
  loadedAt: number
}

/** The first post at the top of the screen and how far down it sat. */
export type FeedAnchor = { tab: FeedTab; reviewId: string; top: number }

type Snapshot = {
  userId: string
  tabs: Partial<Record<FeedTab, CachedTab>>
  /** Reviews posted from Home this visit, shown above both tabs. */
  pinned: FeedReview[]
  anchor: FeedAnchor | null
}

let snapshot: Snapshot | null = null

/** What's still fresh for this account; tabs past FEED_CACHE_MS are dropped. */
export function readFeedCache(userId: string, now = Date.now()) {
  if (!snapshot || snapshot.userId !== userId) return null
  const tabs: Partial<Record<FeedTab, CachedTab>> = {}
  for (const [tab, cached] of Object.entries(snapshot.tabs) as [FeedTab, CachedTab][]) {
    if (now - cached.loadedAt <= FEED_CACHE_MS) tabs[tab] = cached
  }
  return { tabs, pinned: snapshot.pinned, anchor: snapshot.anchor }
}

export function saveFeedCache(
  userId: string,
  tabs: Partial<Record<FeedTab, CachedTab>>,
  pinned: FeedReview[]
) {
  const anchor = snapshot?.userId === userId ? snapshot.anchor : null
  snapshot = { userId, tabs, pinned, anchor }
}

export function saveFeedAnchor(userId: string, anchor: FeedAnchor | null) {
  if (snapshot?.userId === userId) snapshot.anchor = anchor
}

/**
 * A change to one review (a like), written straight into memory. Home's own
 * list gets it too while Home is open; this covers leaving before a save
 * finishes, when Home is already gone.
 */
export function updateCachedReview(reviewId: string, patch: Partial<FeedReview>) {
  if (!snapshot) return
  const set = (list: FeedReview[]) => list.map((r) => (r.id === reviewId ? { ...r, ...patch } : r))
  const tabs: Partial<Record<FeedTab, CachedTab>> = {}
  for (const [tab, cached] of Object.entries(snapshot.tabs) as [FeedTab, CachedTab][]) {
    tabs[tab] = { ...cached, items: set(cached.items) }
  }
  snapshot = { ...snapshot, tabs, pinned: set(snapshot.pinned) }
}

/** After a review is written or deleted anywhere: Home loads fresh next time. */
export function clearFeedCache() {
  snapshot = null
}
