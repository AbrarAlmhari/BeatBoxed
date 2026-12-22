import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight, X } from 'lucide-react'
import { Artwork } from '@/components/feed/Artwork'
import { Modal } from '@/components/ui/Modal'
import { StarRating } from '@/components/ui/StarRating'
import { cardClass } from '@/components/ui/Card'
import { useAuth } from '@/lib/auth'
import { getTasteMatch, type SharedSong, type TasteMatch as Match } from '@/lib/taste'
import { cn } from '@/lib/cn'
import { logWarn } from '@/lib/log'

function summary({ percent, songs }: Match) {
  const loved = songs.find((s) => s.mine >= 4 && s.theirs >= 4)
  if (percent >= 70 && loved) return { lead: 'You both love ', song: loved.title }
  const apart = songs[songs.length - 1]
  if (Math.abs(apart.mine - apart.theirs) >= 2) return { lead: 'You disagree on ', song: apart.title }
  if (loved) return { lead: 'You both love ', song: loved.title }
  return { lead: `From ${songs.length} songs you've both rated`, song: null }
}

/**
 * On someone else's profile: how closely you two rate the same songs. Opens
 * the songs side by side. Not there at all with too few in common.
 */
export function TasteMatch({ userId, name }: { userId: string; name: string }) {
  const { user } = useAuth()
  const [match, setMatch] = useState<Match | null>(null)
  const [open, setOpen] = useState(false)
  const titleId = useId()

  useEffect(() => {
    setMatch(null)
    setOpen(false)
    if (!user) return
    let cancelled = false
    getTasteMatch(user.id, userId)
      .then((m) => !cancelled && setMatch(m))
      .catch((err: unknown) => logWarn('profile', 'taste match failed', { error: err }))
    return () => {
      cancelled = true
    }
  }, [user, userId])

  if (!match) return null
  const { lead, song } = summary(match)

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className={cn(cardClass({ padding: 'none', interactive: true }), 'animate-fade-in flex min-h-16 w-full items-center gap-3.5 px-4 py-3 text-left motion-reduce:animate-none md:max-w-md')}
      >
        <span className="flex shrink-0 -space-x-3" aria-hidden>
          {match.songs.slice(0, 3).map((s) => (
            <Artwork key={s.id} src={s.coverUrl} seed={s.id} className="size-10 rounded-thumb ring-2 ring-surface" />
          ))}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-card-title tabular-nums">{match.percent}% taste match</span>
          <span className="truncate text-secondary text-muted-foreground">
            {lead}
            {song && <bdi className="text-foreground/90">{song}</bdi>}
          </span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
      </button>

      <Modal open={open} onClose={() => setOpen(false)} labelledBy={titleId}>
        <div className="flex items-start gap-2 px-5 pb-3 pt-2 sm:pt-5">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} dir="auto" className="text-section-title">
              You and {name}: {match.percent}%
            </h2>
            <p className="text-secondary text-muted-foreground">
              From {match.songs.length} songs you've both rated. The closer your stars, the higher the match.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close"
            className="-mr-3 -mt-2 grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors duration-200 ease-soft hover:bg-white/5 hover:text-foreground"
          >
            <X className="size-5" strokeWidth={1.75} />
          </button>
        </div>
        <ul className="flex flex-col gap-1 overflow-y-auto px-3 pb-4">
          {match.songs.map((s) => (
            <SharedRow key={s.id} song={s} name={name} />
          ))}
        </ul>
      </Modal>
    </>
  )
}

function SharedRow({ song, name }: { song: SharedSong; name: string }) {
  return (
    <li>
      <Link
        to={`/song/${song.id}`}
        aria-label={`${song.title} by ${song.artistName}. You gave it ${song.mine}, ${name} gave it ${song.theirs}, out of 5.`}
        className="flex min-h-16 items-center gap-3 rounded-inset px-2 py-2 transition-colors duration-200 ease-soft hover:bg-white/5"
      >
        <Artwork src={song.coverUrl} seed={song.id} className="size-12 shrink-0 rounded-thumb" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span dir="auto" className="truncate text-body font-semibold">
            {song.title}
          </span>
          <span dir="auto" className="truncate text-meta text-muted-foreground">
            {song.artistName}
          </span>
        </span>
        <span className="flex shrink-0 flex-col gap-1 text-meta text-muted-foreground">
          <span className="flex items-center justify-end gap-2">
            You <StarRating value={song.mine} size={12} />
          </span>
          <span className="flex items-center justify-end gap-2">
            <span dir="auto" className="max-w-20 truncate">
              {name}
            </span>
            <StarRating value={song.theirs} size={12} />
          </span>
        </span>
      </Link>
    </li>
  )
}
