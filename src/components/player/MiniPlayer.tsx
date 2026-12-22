import { useRef } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Disc3, Loader2, Pause, Play, SkipBack, SkipForward, Volume1, Volume2, VolumeX, X } from 'lucide-react'
import { usePlayer } from '@/lib/player'
import { cn } from '@/lib/cn'

/**
 * Slim bar once something is playing. Sits above the bottom nav on phones and
 * along the bottom on desktop. AppShell adds matching bottom padding so the
 * page never hides behind it.
 *
 * Hidden while Now Playing is open: that page has every control already.
 */
export function MiniPlayer() {
  const {
    current,
    isPlaying,
    loading,
    unavailable,
    skipNotice,
    position,
    duration,
    toggle,
    next,
    previous,
    stop,
    seek,
    volume,
    setVolume,
  } = usePlayer()
  /** What Unmute goes back to. */
  const beforeMute = useRef(1)
  const { pathname } = useLocation()

  if (!current || pathname === '/now-playing') return null
  const pct = duration > 0 ? (position / duration) * 100 : 0

  return (
    <div
      // A named region: the bar holds several links now, so "the mini
      // player" needs a handle of its own for assistive tech and tests.
      role="region"
      aria-label="Mini player"
      className="glass-bar fixed inset-x-0 bottom-[calc(60px+env(safe-area-inset-bottom))] z-30 border-t border-line shadow-[0_-12px_30px_-18px_rgb(139_92_246/0.45)] md:bottom-0 md:left-20 lg:left-60"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <div className="group/seek relative h-0.5 w-full bg-line">
        {/* From tablets up the line itself can be dragged or clicked; the
            slider is taller than it looks. Phones have Now Playing for that. */}
        <input
          type="range"
          min={0}
          max={duration || 30}
          step={0.1}
          value={position}
          onChange={(e) => seek(Number(e.target.value))}
          disabled={unavailable || duration === 0}
          aria-label="Song position"
          aria-valuetext={`${Math.floor(position)} of ${Math.round(duration || 30)} seconds`}
          className="peer absolute inset-x-0 -top-2 z-10 hidden h-4 w-full cursor-pointer opacity-0 disabled:cursor-default md:block"
        />
        <span
          aria-hidden
          className="pointer-events-none absolute top-1/2 hidden size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white opacity-0 shadow-card transition-opacity duration-150 peer-focus-visible:opacity-100 peer-focus-visible:ring-4 peer-focus-visible:ring-primary/50 peer-enabled:group-hover/seek:opacity-100 md:block"
          style={{ left: `${pct}%` }}
        />
        <div
          className="h-full bg-gradient-to-r from-primary to-accent shadow-[0_0_8px_rgb(139_92_246/0.8)] transition-[width] duration-200 ease-linear"
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="mx-auto flex w-full max-w-[1400px] items-center gap-3 px-4 py-2 sm:px-6 lg:px-8">
        {/* Cover and title open Now Playing; the artist line is its own link
            to the artist page. They're siblings rather than nested, because
            an anchor inside an anchor is invalid and the browser drops it. */}
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <Link
            to="/now-playing"
            aria-label="Now playing"
            className="size-11 shrink-0 overflow-hidden rounded-thumb"
          >
            {current.coverUrl ? (
              <img src={current.coverUrl} alt="" className="size-full object-cover" />
            ) : (
              <span className="grid size-full place-items-center bg-surface-2">
                <Disc3 className="size-5 text-muted-foreground" strokeWidth={1.5} />
              </span>
            )}
          </Link>
          <span className="flex min-w-0 flex-col">
            <Link
              to="/now-playing"
              dir="auto"
              className="truncate font-heading text-secondary font-semibold text-foreground"
            >
              {current.title}
            </Link>
            {/* The skip notice takes the artist's place rather than adding a
                row, so the bar doesn't change height mid-queue. */}
            {skipNotice ? (
              <span className="truncate text-meta text-muted-foreground">
                {skipNotice}
              </span>
            ) : unavailable ? (
              <span className="truncate text-meta text-muted-foreground">
                Preview unavailable
              </span>
            ) : current.artistId ? (
              <Link
                to={`/artist/${current.artistId}`}
                dir="auto"
                className="truncate text-meta text-muted-foreground transition-colors duration-200 ease-soft hover:text-foreground"
              >
                {current.artistName}
              </Link>
            ) : (
              <span dir="auto" className="truncate text-meta text-muted-foreground">
                {current.artistName}
              </span>
            )}
          </span>
        </div>

        {/* Hidden on the narrowest phones, where four controls and the title
            leave the title no room. Now Playing still has it there. */}
        <button
          type="button"
          onClick={previous}
          aria-label="Previous"
          className="hidden size-11 shrink-0 place-items-center rounded-full text-muted-foreground transition-all duration-200 ease-soft hover:bg-white/5 hover:text-foreground active:scale-95 min-[380px]:grid"
        >
          <SkipBack className="size-5" strokeWidth={2} />
        </button>

        <button
          type="button"
          onClick={() => toggle()}
          disabled={loading || unavailable}
          aria-label={isPlaying ? 'Pause' : 'Play'}
          className={cn(
            'grid size-11 shrink-0 place-items-center rounded-full bg-primary-solid text-white shadow-glow-sm transition-all duration-200 ease-soft hover:bg-primary-deep active:scale-95',
            (loading || unavailable) && 'opacity-40'
          )}
        >
          {loading ? (
            <Loader2 className="size-5 animate-spin" strokeWidth={2} aria-hidden />
          ) : isPlaying ? (
            <Pause className="size-5 fill-current" strokeWidth={2} />
          ) : (
            <Play className="size-5 translate-x-px fill-current" strokeWidth={2} />
          )}
        </button>

        <button
          type="button"
          onClick={next}
          aria-label="Next"
          className="grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground transition-all duration-200 ease-soft hover:bg-white/5 hover:text-foreground active:scale-95"
        >
          <SkipForward className="size-5" strokeWidth={2} />
        </button>

        {/* Phones use their own volume buttons (iPhones ignore this one). */}
        <div className="hidden items-center lg:flex">
          <button
            type="button"
            onClick={() => {
              if (volume > 0) beforeMute.current = volume
              setVolume(volume > 0 ? 0 : beforeMute.current)
            }}
            aria-label={volume > 0 ? 'Mute' : 'Unmute'}
            className="grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors duration-200 ease-soft hover:bg-white/5 hover:text-foreground"
          >
            {volume === 0 ? (
              <VolumeX className="size-5" strokeWidth={2} />
            ) : volume < 0.5 ? (
              <Volume1 className="size-5" strokeWidth={2} />
            ) : (
              <Volume2 className="size-5" strokeWidth={2} />
            )}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => setVolume(Number(e.target.value))}
            aria-label="Volume"
            aria-valuetext={`${Math.round(volume * 100)}%`}
            className="h-1.5 w-24 cursor-pointer accent-primary"
          />
        </div>

        {/* Stops playback and unmounts the bar: stop() clears the queue, and
            this component renders nothing without a current track. Separated
            by a hairline so it doesn't read as another transport control —
            it's the one button here that ends the session. */}
        <span aria-hidden className="h-6 w-px shrink-0 bg-line-strong" />
        <button
          type="button"
          onClick={stop}
          aria-label="Close player"
          title="Stop and close the player"
          className="grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground transition-all duration-200 ease-soft hover:bg-white/5 hover:text-foreground active:scale-95"
        >
          <X className="size-5" strokeWidth={2} />
        </button>
      </div>
    </div>
  )
}
