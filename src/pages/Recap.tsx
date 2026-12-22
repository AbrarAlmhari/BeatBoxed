import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Loader2, Pause, Play, Share2 } from 'lucide-react'
import { Artwork } from '@/components/feed/Artwork'
import { SharePicture } from '@/components/share/SharePicture'
import { Card } from '@/components/ui/Card'
import { EmptyState, emptyActionClass, emptySecondaryActionClass } from '@/components/ui/EmptyState'
import { PageGlow } from '@/components/ui/PageGlow'
import { SectionHeader } from '@/components/ui/SectionHeader'
import { Skeleton } from '@/components/ui/Skeleton'
import { StarRating } from '@/components/ui/StarRating'
import { useAuth } from '@/lib/auth'
import { useProfile } from '@/hooks/useProfile'
import { COVER_FALLBACK, useCoverColors } from '@/lib/coverColors'
import { usePlayer } from '@/lib/player'
import { usePageTitle } from '@/lib/pageTitle'
import {
  getRecap,
  markRecapSeen,
  monthKey,
  monthName,
  parseMonth,
  RECAP_MIN,
  shiftMonth,
  type Recap as Month,
  type RecapSong,
} from '@/lib/recap'
import { drawRecap } from '@/lib/share'
import { cn } from '@/lib/cn'
import { logError } from '@/lib/log'

const TOP = 5

/**
 * Your month in music (/recap?month=2026-12): the songs you rated highest,
 * the artist you rated most, and which days you were listening, with a
 * picture to share. Only ever your own. Arrows step through the months.
 */
export default function Recap() {
  const { user } = useAuth()
  const { profile, displayName } = useProfile()
  const [params, setParams] = useSearchParams()
  const thisMonth = monthKey(new Date())
  const month = parseMonth(params.get('month')) ?? thisMonth
  const name = monthName(month)
  usePageTitle(`Your ${name} in music`)

  const [recap, setRecap] = useState<Month | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [sharing, setSharing] = useState(false)
  const ready = recap?.month === month ? recap : null
  const colors = useCoverColors(ready?.songs[0]?.coverUrl)

  useEffect(() => {
    if (!user) return
    let cancelled = false
    setFailed(false)
    markRecapSeen(month)
    getRecap(user.id, month)
      .then((r) => !cancelled && setRecap(r))
      .catch((err: unknown) => {
        logError('recap', 'recap failed', { error: err })
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [user, month, attempt])

  const step = (by: number) => setParams({ month: shiftMonth(month, by) }, { replace: true })
  const arrow =
    'grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors duration-200 ease-soft hover:bg-white/5 hover:text-foreground disabled:pointer-events-none disabled:opacity-30'
  const enough = ready && ready.total >= RECAP_MIN

  return (
    <div className="relative isolate">
      <PageGlow strength="hero" colors={colors ?? COVER_FALLBACK} />
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 pb-4 pt-2 md:gap-8">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="-ml-3 flex items-center gap-1">
            <button type="button" onClick={() => step(-1)} aria-label="Previous month" className={arrow}>
              <ChevronLeft className="size-5" strokeWidth={2} />
            </button>
            <h1 aria-live="polite" className="min-w-0 flex-1 text-balance text-center text-page-title sm:text-left md:text-[32px]">
              Your {name} in music
            </h1>
            <button type="button" onClick={() => step(1)} disabled={month >= thisMonth} aria-label="Next month" className={arrow}>
              <ChevronRight className="size-5" strokeWidth={2} />
            </button>
          </div>
          {enough && (
            <button
              type="button"
              onClick={() => setSharing(true)}
              className="btn-primary min-h-11 px-5 text-button transition-all duration-200 ease-soft active:scale-[0.98]"
            >
              <Share2 className="size-4" strokeWidth={2} aria-hidden />
              Share your month
            </button>
          )}
        </header>

        {failed ? (
          <EmptyState
            face="sad"
            tone="error"
            title="Couldn't load your month."
            action={
              <button type="button" onClick={() => setAttempt((n) => n + 1)} className={emptySecondaryActionClass}>
                Retry
              </button>
            }
          />
        ) : !ready ? (
          <div role="status" className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <span className="sr-only">Loading your month…</span>
            <Skeleton tone="page" className="aspect-square rounded-card" />
            <Skeleton tone="page" className="h-80 rounded-card md:h-auto" />
          </div>
        ) : !enough ? (
          <EmptyState
            face="thinking-sticker"
            title={ready.total === 0 ? `You didn't rate anything in ${name}` : `Only ${ready.total} rated in ${name}`}
            detail={
              month === thisMonth
                ? `Rate ${RECAP_MIN - ready.total} more this month and your recap appears here.`
                : `A recap needs at least ${RECAP_MIN} ratings. Try another month.`
            }
            action={
              month === thisMonth ? (
                <Link to="/explore" className={emptyActionClass}>
                  Find songs to rate
                </Link>
              ) : (
                <button type="button" onClick={() => setParams({}, { replace: true })} className={emptySecondaryActionClass}>
                  This month
                </button>
              )
            }
          />
        ) : (
          <Body key={month} recap={ready} name={name} />
        )}
      </div>

      {enough && (
        <SharePicture
          open={sharing}
          onClose={() => setSharing(false)}
          title="Share your month"
          alt={`My ${name} in music: ${ready.total} songs rated, ${ready.average.toFixed(1)} stars on average. Top song: ${ready.songs[0].title} by ${ready.songs[0].artistName}.`}
          text={`My ${name} in music, on Beatboxed`}
          draw={() =>
            drawRecap({
              month: name,
              handle: profile?.username ? `@${profile.username}` : displayName,
              total: ready.total,
              average: ready.average,
              artists: ready.artists,
              topArtist: ready.topArtist?.name ?? null,
              songs: ready.songs.slice(0, TOP),
            })
          }
        />
      )}
    </div>
  )
}

function Body({ recap, name }: { recap: Month; name: string }) {
  const [best, ...rest] = recap.songs
  const top = rest.slice(0, TOP - 1)
  const more = recap.total - recap.before
  return (
    <div className="animate-fade-in flex flex-col gap-6 motion-reduce:animate-none md:gap-8">
      <p className="max-w-prose text-[17px] leading-relaxed text-foreground/90">
        You rated{' '}
        <b className="font-semibold text-foreground">
          {recap.total} {recap.total === 1 ? 'song' : 'songs'}
        </b>{' '}
        by {recap.artists} {recap.artists === 1 ? 'artist' : 'artists'}, averaging{' '}
        <b className="font-semibold tabular-nums text-foreground">{recap.average.toFixed(1)} stars</b>.
        {recap.before > 0 && more !== 0 && ` That's ${Math.abs(more)} ${more > 0 ? 'more' : 'fewer'} than the month before.`}
      </p>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 md:gap-8">
        <BestSong song={best} queue={recap.songs} />
        <div className="flex min-w-0 flex-col gap-6">
          {top.length > 0 && (
            <section aria-labelledby="recap-next">
              <SectionHeader id="recap-next" title="Also up there" className="mb-2" />
              <ol className="flex flex-col">
                {top.map((s, i) => (
                  <li key={s.id}>
                    <Link
                      to={`/song/${s.id}`}
                      className="-mx-2 flex min-h-16 items-center gap-3 rounded-inset px-2 py-2 transition-colors duration-200 ease-soft hover:bg-white/5"
                    >
                      <span className="w-4 shrink-0 text-center text-secondary tabular-nums text-muted-foreground">{i + 2}</span>
                      <Artwork src={s.coverUrl} seed={s.id} className="size-12 rounded-thumb" />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span dir="auto" className="truncate text-body font-semibold">
                          {s.title}
                        </span>
                        <span dir="auto" className="truncate text-meta text-muted-foreground">
                          {s.artistName}
                        </span>
                      </span>
                      <StarRating value={s.rating} size={13} />
                    </Link>
                  </li>
                ))}
              </ol>
            </section>
          )}
          {recap.topArtist && (
            <section aria-labelledby="recap-artist">
              <SectionHeader id="recap-artist" title="On repeat" className="mb-2" />
              <p className="text-body text-muted-foreground">
                {recap.topArtist.id ? (
                  <Link
                    to={`/artist/${recap.topArtist.id}`}
                    dir="auto"
                    className="text-card-title text-foreground underline decoration-white/25 underline-offset-4 transition-colors duration-200 ease-soft hover:text-accent"
                  >
                    {recap.topArtist.name}
                  </Link>
                ) : (
                  <span className="text-card-title text-foreground">{recap.topArtist.name}</span>
                )}
                , with {recap.topArtist.count} songs averaging {recap.topArtist.average.toFixed(1)} stars.
              </p>
            </section>
          )}
        </div>
      </div>

      <Days recap={recap} name={name} />
    </div>
  )
}

function BestSong({ song, queue }: { song: RecapSong; queue: RecapSong[] }) {
  const player = usePlayer()
  const mine = player.current?.id === song.id
  const playing = mine && player.isPlaying
  return (
    <section aria-label="Your top song" className="relative overflow-hidden rounded-card shadow-raised">
      <Artwork src={song.coverUrl} seed={song.id} alt={`Cover of ${song.title}`} className="aspect-square w-full rounded-none" />
      <div className="absolute inset-x-0 bottom-0 flex items-end gap-3 bg-gradient-to-t from-black/90 via-black/65 to-transparent p-5 pt-24">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="text-secondary font-medium text-white/80">Your top song</p>
          <Link to={`/song/${song.id}`} dir="auto" className="line-clamp-2 font-heading text-[24px] font-bold leading-tight text-white">
            {song.title}
          </Link>
          <p dir="auto" className="truncate text-body text-white/80">
            {song.artistName}
          </p>
          <StarRating value={song.rating} size={16} />
        </div>
        <button
          type="button"
          onClick={() => (mine ? player.toggle() : player.playQueue(queue, 0))}
          aria-label={playing ? `Pause ${song.title}` : `Play ${song.title}`}
          className="grid size-14 shrink-0 place-items-center rounded-full bg-primary-solid text-white shadow-glow transition-all duration-200 ease-soft hover:bg-primary-deep active:scale-95"
        >
          {mine && player.loading ? (
            <Loader2 className="size-5 animate-spin" aria-hidden />
          ) : playing ? (
            <Pause className="size-5 fill-current" strokeWidth={0} aria-hidden />
          ) : (
            <Play className="ml-0.5 size-5 fill-current" strokeWidth={0} aria-hidden />
          )}
        </button>
      </div>
    </section>
  )
}

/** The month as a calendar: the more you rated on a day, the brighter it is. */
function Days({ recap, name }: { recap: Month; name: string }) {
  const max = Math.max(...recap.days)
  const busiest = recap.days.indexOf(max) + 1
  const active = recap.days.filter((n) => n > 0).length
  const [y, m] = recap.month.split('-').map(Number)
  const lead = new Date(y, m - 1, 1).getDay()
  return (
    <Card as="section" padding="none" aria-labelledby="recap-days" className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:gap-10">
      <div className="flex max-w-xs flex-col gap-1">
        <h2 id="recap-days" className="text-section-title">
          {active === 1 ? 'One day of listening' : `${active} days of listening`}
        </h2>
        <p className="text-body text-muted-foreground">
          {max > 1
            ? `Your busiest was ${name.split(' ')[0]} ${busiest}, with ${max} songs.`
            : 'Never more than one song a day.'}
        </p>
      </div>
      <div aria-hidden className="grid w-full max-w-[308px] grid-cols-7 gap-1.5">
        {Array.from({ length: lead }, (_, i) => (
          <span key={`lead-${i}`} />
        ))}
        {recap.days.map((n, i) => (
          <span
            key={i}
            title={n ? `${n} rated` : undefined}
            className={cn(
              'grid aspect-square place-items-center rounded-md text-[11px] tabular-nums',
              n === 0
                ? 'bg-white/[0.04] text-muted-foreground'
                : n / max > 0.5
                  ? 'bg-primary-solid font-semibold text-white'
                  : 'bg-primary/30 font-semibold text-white'
            )}
          >
            {i + 1}
          </span>
        ))}
      </div>
    </Card>
  )
}
