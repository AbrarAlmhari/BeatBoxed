import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Loader2, PenLine, Share2, Trash2 } from 'lucide-react'
import { ReviewCard } from './ReviewCard'
import { reviewListClass } from '@/components/feed/FeedCard'
import { ShareReview } from '@/components/share/ShareReview'
import { ReviewForm } from './ReviewForm'
import { FormAlert } from '@/components/auth/FormAlert'
import { useAuth } from '@/lib/auth'
import { useProfile } from '@/hooks/useProfile'
import { deleteReview, getMyReview, getSongReviews, upsertReview } from '@/lib/catalog'
import type { ReviewWithAuthor } from '@/lib/types'
import { EmptyState } from '@/components/ui/EmptyState'
import { SONG_REVIEWS_PAGE_SIZE as PAGE_SIZE } from '@/lib/config'
import { logError, logWarn } from '@/lib/log'

export function ReviewsTab({
  songId,
  onStatsChange,
  targetReviewId,
  targetCommentId,
  replyToTarget = false,
  song,
  version = 0,
}: {
  songId: string
  /** Fires after any successful write so the header average can refresh. */
  onStatsChange: () => void
  /** From ?review= on a notification deep link. */
  targetReviewId?: string | null
  /** From &comment= — opens that review's thread as well. */
  targetCommentId?: string | null
  /** From &reply=1: the reply box opens, replying to that comment. */
  replyToTarget?: boolean
  /** For the cards' glow and the comments sheet's song row. */
  song?: { id: string; title: string; artistName: string; coverUrl: string | null }
  /** Changes when your rating was changed elsewhere on the page. */
  version?: number
}) {
  const { user } = useAuth()
  const { displayName } = useProfile()
  const navigate = useNavigate()
  const location = useLocation()

  const [reviews, setReviews] = useState<ReviewWithAuthor[] | null>(null)
  const [total, setTotal] = useState(0)
  /** Your review when it's further down than what's loaded. */
  const [mine, setMine] = useState<ReviewWithAuthor | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Counts reads of the list, so an older answer never replaces a newer one. */
  const latestRead = useRef(0)

  useEffect(() => {
    let cancelled = false
    const read = ++latestRead.current
    setReviews(null)
    getSongReviews(songId, { limit: PAGE_SIZE, viewerId: user?.id })
      .then(({ reviews: r, total: t }) => {
        if (cancelled || read !== latestRead.current) return
        setReviews(r)
        setTotal(t)
      })
      .catch((err: unknown) => {
        logError('song', 'reviews lookup failed', { error: err })
        if (!cancelled && read === latestRead.current) {
          setReviews([])
          setTotal(0)
        }
      })
    return () => {
      cancelled = true
    }
  }, [songId, user?.id])

  /**
   * Re-read everything already on screen, so a write can't desync the list.
   * Only the newest read counts: with two quick changes, the first one's
   * answer can arrive last and bring back a rating that was just cleared.
   */
  const refreshLoaded = useCallback(
    async (loadedCount: number) => {
      const read = ++latestRead.current
      const { reviews: r, total: t } = await getSongReviews(songId, {
        limit: Math.max(loadedCount, PAGE_SIZE),
        viewerId: user?.id,
      })
      if (read !== latestRead.current) return
      setReviews(r)
      setTotal(t)
    },
    [songId, user?.id]
  )

  // Your rating changed in the star card: read the list again, leaving an
  // open form alone.
  const loaded = useRef(0)
  loaded.current = reviews?.length ?? 0
  const seenVersion = useRef(version)
  useEffect(() => {
    if (seenVersion.current === version) return
    seenVersion.current = version
    refreshLoaded(loaded.current).catch((err) => logWarn('song', 'reviews refresh failed', { error: err }))
  }, [version, refreshLoaded])

  // On a song with many reviews, yours can be past the first page. Without
  // it the page would offer to write a second one, replacing the first.
  const listed = !user || reviews === null || reviews.some((r) => r.userId === user.id) || reviews.length >= total
  useEffect(() => {
    if (listed || !user) return setMine(null)
    let cancelled = false
    getMyReview(songId, user.id)
      .then((r) => !cancelled && setMine(r))
      .catch((err) => logWarn('song', 'own review failed', { error: err }))
    return () => {
      cancelled = true
    }
  }, [listed, songId, user, reviews])

  async function loadMore() {
    if (!reviews) return
    setLoadingMore(true)
    try {
      const { reviews: next, total: t } = await getSongReviews(songId, {
        limit: PAGE_SIZE,
        offset: reviews.length,
        viewerId: user?.id,
      })
      // Guard against a row shifting pages if someone posts mid-scroll.
      const seen = new Set(reviews.map((r) => r.id))
      setReviews([...reviews, ...next.filter((r) => !seen.has(r.id))])
      setTotal(t)
    } catch (err) {
      logError('song', 'load more failed', { error: err })
      setError("Couldn't load more reviews.")
    } finally {
      setLoadingMore(false)
    }
  }

  const myReview = user ? (reviews?.find((r) => r.userId === user.id) ?? mine) : null
  const others = reviews?.filter((r) => r.userId !== user?.id) ?? []

  function startWriting() {
    // Sending an anonymous user to a form they can't submit is a dead end.
    if (!user) {
      navigate('/login', { state: { from: location.pathname } })
      return
    }
    setError(null)
    setFormOpen(true)
  }

  async function handleSubmit(
    rating: number,
    title: string | null,
    body: string | null
  ) {
    if (!user) return
    const isEdit = Boolean(myReview)
    const previous = reviews ?? []

    // Optimistic: show it immediately, then reconcile with the server so a
    // concurrent review from someone else doesn't get lost.
    const optimistic: ReviewWithAuthor = {
      id: myReview?.id ?? `pending-${user.id}`,
      userId: user.id,
      rating,
      title,
      body,
      createdAt: myReview?.createdAt ?? new Date().toISOString(),
      edited: isEdit,
      // Editing keeps existing engagement; a new review starts at zero.
      likeCount: myReview?.likeCount ?? 0,
      likedByMe: myReview?.likedByMe ?? false,
      commentCount: myReview?.commentCount ?? 0,
      author: myReview?.author ?? {
        username: null,
        displayName,
        avatarUrl: null,
      },
    }
    setReviews(
      isEdit
        ? previous.map((r) => (r.userId === user.id ? optimistic : r))
        : [optimistic, ...previous]
    )
    if (!isEdit) setTotal((t) => t + 1)

    try {
      await upsertReview({
        songId,
        userId: user.id,
        rating,
        title,
        body,
        isEdit,
      })
      setFormOpen(false)
      await refreshLoaded(previous.length + (isEdit ? 0 : 1))
      onStatsChange()
    } catch (err) {
      setReviews(previous)
      if (!isEdit) setTotal((t) => Math.max(0, t - 1))
      throw err // ReviewForm keeps itself open and shows the message
    }
  }

  async function handleDelete() {
    if (!user) return
    const previous = reviews ?? []
    setConfirmingDelete(false)
    setDeleting(true)
    setMine(null)
    setReviews(previous.filter((r) => r.userId !== user.id))
    setTotal((t) => Math.max(0, t - 1))

    try {
      await deleteReview(songId, user.id)
      await refreshLoaded(Math.max(previous.length - 1, PAGE_SIZE))
      onStatsChange()
    } catch (err) {
      logError('song', 'review delete failed', { error: err })
      setReviews(previous)
      setTotal((t) => t + 1)
      setError("Couldn't delete your review. Try again.")
    } finally {
      setDeleting(false)
    }
  }

  if (reviews === null) {
    return (
      <div className="flex items-center gap-2 px-1 text-body text-muted-foreground">
        <Loader2 className="size-4 animate-spin" strokeWidth={2} aria-hidden />
        Loading reviews…
      </div>
    )
  }

  const hasMore = reviews.length < total

  return (
    <div className="flex flex-col gap-4">
      {error && <FormAlert tone="error">{error}</FormAlert>}

      {formOpen ? (
        <ReviewForm
          existing={myReview}
          onSubmit={handleSubmit}
          onCancel={() => setFormOpen(false)}
        />
      ) : myReview ? (
        <div className="light-edge relative -mx-4 flex flex-col overflow-hidden border-y border-primary/25 bg-primary/[0.06] pb-3 sm:mx-0 sm:rounded-card sm:border">
          <p className="px-4 pt-3 text-meta text-muted-foreground sm:px-5">Your review</p>
          <ReviewCard
            review={myReview}
            highlight={myReview.id === targetReviewId}
            openComments={Boolean(targetCommentId) && myReview.id === targetReviewId}
            highlightCommentId={myReview.id === targetReviewId ? targetCommentId : null}
            replyToCommentId={myReview.id === targetReviewId && replyToTarget ? targetCommentId : null}
            song={song}
          />

          {confirmingDelete ? (
            <div className="flex flex-wrap items-center gap-2 px-4 sm:px-5">
              <span className="text-secondary text-foreground">
                Delete your review?
              </span>
              <button
                type="button"
                onClick={handleDelete}
                className="min-h-11 rounded-button bg-danger/15 px-3.5 text-button text-danger transition-all duration-200 ease-soft hover:bg-danger/25 active:scale-[0.98]"
              >
                Yes, delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmingDelete(false)}
                className="min-h-11 rounded-button px-3.5 text-button text-muted-foreground transition-colors duration-200 ease-soft hover:text-foreground"
              >
                Keep it
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2 px-4 sm:px-5">
              <button
                type="button"
                onClick={() => setFormOpen(true)}
                className="flex min-h-11 items-center gap-2 rounded-button border border-line-strong bg-surface px-3.5 text-button text-muted-foreground transition-all duration-200 ease-soft hover:text-foreground active:scale-[0.98]"
              >
                <PenLine className="size-4" strokeWidth={1.75} />
                Edit your review
              </button>
              {song && (
                <button
                  type="button"
                  onClick={() => setSharing(true)}
                  className="flex min-h-11 items-center gap-2 rounded-button border border-line-strong bg-surface px-3.5 text-button text-muted-foreground transition-all duration-200 ease-soft hover:text-foreground active:scale-[0.98]"
                >
                  <Share2 className="size-4" strokeWidth={1.75} aria-hidden />
                  Share
                </button>
              )}
              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                disabled={deleting}
                className="flex min-h-11 items-center gap-2 rounded-button px-3.5 text-button text-muted-foreground transition-colors duration-200 ease-soft hover:text-danger disabled:opacity-60"
              >
                {deleting ? (
                  <Loader2 className="size-4 animate-spin" strokeWidth={2} aria-hidden />
                ) : (
                  <Trash2 className="size-4" strokeWidth={1.75} />
                )}
                Delete
              </button>
            </div>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={startWriting}
          className="flex min-h-14 items-center justify-center gap-2 rounded-card border border-line bg-surface px-5 py-4 text-button text-foreground shadow-card transition-all duration-200 ease-soft hover:bg-surface-2 active:scale-[0.99]"
        >
          <PenLine className="size-[18px] text-primary" strokeWidth={1.75} />
          Write a review
        </button>
      )}

      {song && myReview && (
        <ShareReview
          open={sharing}
          onClose={() => setSharing(false)}
          review={{
            id: myReview.id,
            songId,
            title: song.title,
            artistName: song.artistName,
            coverUrl: song.coverUrl,
            rating: myReview.rating,
            headline: myReview.title,
            body: myReview.body,
            handle: myReview.author?.username ? `@${myReview.author.username}` : displayName,
          }}
        />
      )}

      {others.length === 0 && !myReview ? (
        <EmptyState face="thinking-sticker" title="No reviews yet" detail="Be the first to rate this song." />
      ) : (
        others.length > 0 && (
          <div className={reviewListClass}>
            {others.map((r) => (
              <ReviewCard
                key={r.id}
                review={r}
                highlight={r.id === targetReviewId}
                openComments={Boolean(targetCommentId) && r.id === targetReviewId}
                highlightCommentId={r.id === targetReviewId ? targetCommentId : null}
                replyToCommentId={r.id === targetReviewId && replyToTarget ? targetCommentId : null}
                song={song}
              />
            ))}
          </div>
        )
      )}

      {hasMore && (
        <button
          type="button"
          onClick={loadMore}
          disabled={loadingMore}
          className="flex min-h-11 items-center justify-center gap-2 rounded-button border border-line bg-surface px-4 py-3 text-button text-muted-foreground shadow-card transition-all duration-200 ease-soft hover:bg-surface-2 hover:text-foreground active:scale-[0.99] disabled:opacity-60"
        >
          {loadingMore && (
            <Loader2 className="size-4 animate-spin" strokeWidth={2} aria-hidden />
          )}
          Load more reviews ({total - reviews.length} left)
        </button>
      )}
    </div>
  )
}
