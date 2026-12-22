import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Star } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { RatingBars } from '@/components/ui/RatingBars'
import { useAuth } from '@/lib/auth'
import { deleteReview } from '@/lib/catalog'
import { setMyRating } from '@/lib/mood'
import { consensus, getMyRating, getSpread, SPREAD_MIN, spreadTotal, type MyRating, type Spread } from '@/lib/ratings'
import { useToast } from '@/lib/toast'
import { cn } from '@/lib/cn'
import { logError, logWarn } from '@/lib/log'

const WORDS = ['', 'Not for me', 'It has moments', 'It’s good', 'Really good', 'All-time favourite']

/**
 * Rate the song with one tap, beside how everyone else rated it. A tap
 * saves straight away and leaves any written review as it is; the form
 * below is for saying why. `version` changes when a review is written or
 * deleted there, and `onRated` tells the page about a change made here.
 */
export function RatingCard({
  songId,
  version,
  onRated,
  onWrite,
}: {
  songId: string
  version: number
  onRated: () => void
  /** To the reviews section. */
  onWrite: () => void
}) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const toast = useToast()
  const [mine, setMine] = useState<MyRating | null | undefined>(undefined)
  const [spread, setSpread] = useState<Spread | null>(null)
  const [hover, setHover] = useState(0)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    const [m, s] = await Promise.all([user ? getMyRating(songId, user.id) : null, getSpread(songId)])
    return { m, s }
  }, [songId, user])

  useEffect(() => {
    let cancelled = false
    load()
      .then(({ m, s }) => {
        if (cancelled) return
        setMine(m)
        setSpread(s)
      })
      .catch((err: unknown) => {
        logWarn('song', 'ratings failed', { song: songId, error: err })
        // Rating still works; only what was there before is unknown.
        if (!cancelled) setMine(null)
      })
    return () => {
      cancelled = true
    }
  }, [load, songId, version])

  async function save(next: number | null) {
    if (!user) {
      navigate('/login', { state: { from: location.pathname } })
      return
    }
    const before = mine ?? null
    setMine(next === null ? null : { rating: next, written: before?.written ?? false })
    setSaving(true)
    try {
      if (next === null) await deleteReview(songId, user.id)
      else await setMyRating(songId, user.id, next)
      onRated()
    } catch (err) {
      logError('song', 'rating failed', { song: songId, error: err })
      setMine(before)
      toast.show({ message: "Couldn't save your rating. Try again." })
    } finally {
      setSaving(false)
      setHover(0)
    }
  }

  const rating = mine?.rating ?? 0
  const shown = hover || rating
  const total = spread ? spreadTotal(spread) : 0
  const verdict = spread && consensus(spread)

  return (
    <Card
      as="section"
      aria-label="Rate this song"
      padding="none"
      className={cn('grid', total >= SPREAD_MIN && 'divide-y divide-line md:grid-cols-2 md:divide-x md:divide-y-0')}
    >
      <div className="flex flex-col items-center gap-1 px-4 py-4 text-center md:justify-center md:px-5">
        <p className="text-card-title" role="status">
          {rating ? `You gave it ${rating} ${rating === 1 ? 'star' : 'stars'}` : 'What would you give it?'}
        </p>
        <div role="group" aria-label="Your rating" className="flex" onMouseLeave={() => setHover(0)}>
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              disabled={saving || mine === undefined}
              aria-pressed={rating === n}
              aria-label={`Rate ${n} out of 5`}
              onMouseEnter={() => setHover(n)}
              onFocus={() => setHover(n)}
              onBlur={() => setHover(0)}
              onClick={() => n !== rating && void save(n)}
              className="grid size-12 place-items-center rounded-full transition-transform duration-150 ease-soft active:scale-90 motion-reduce:transition-none"
            >
              <Star
                aria-hidden
                strokeWidth={1.5}
                className={cn(
                  'size-8 transition-colors duration-150 ease-soft',
                  n <= shown ? 'fill-star text-star' : 'text-muted-foreground/60'
                )}
              />
            </button>
          ))}
        </div>
        <div className="flex min-h-11 items-center justify-center gap-1 text-secondary text-muted-foreground">
          {hover ? (
            <span aria-hidden>{WORDS[hover]}</span>
          ) : rating ? (
            <>
              <button
                type="button"
                onClick={onWrite}
                className="min-h-11 rounded-button px-3 text-button text-accent transition-colors duration-200 ease-soft hover:text-foreground"
              >
                {mine?.written ? 'See your review' : 'Say why'}
              </button>
              {/* A written review is deleted from the review itself. */}
              {!mine?.written && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void save(null)}
                  className="min-h-11 rounded-button px-3 text-button text-muted-foreground transition-colors duration-200 ease-soft hover:text-foreground"
                >
                  Clear
                </button>
              )}
            </>
          ) : (
            <span>Tap a star. You can say why later.</span>
          )}
        </div>
      </div>

      {spread && total >= SPREAD_MIN && (
        <div className="flex flex-col justify-center gap-3 px-4 py-4 md:px-5">
          <p className="text-card-title">{verdict ?? 'How people rated it'}</p>
          <RatingBars spread={spread} className="flex-none" />
        </div>
      )}
    </Card>
  )
}
