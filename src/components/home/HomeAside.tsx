import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Loader2, Pause, Play } from 'lucide-react'
import { Artwork } from '@/components/feed/Artwork'
import { PersonAvatar } from '@/components/conversations/PersonAvatar'
import { UserFollowButton } from '@/components/people/UserFollowButton'
import { Card } from '@/components/ui/Card'
import { SectionHeader } from '@/components/ui/SectionHeader'
import { Skeleton } from '@/components/ui/Skeleton'
import { useAuth } from '@/lib/auth'
import { getFollowStates, getRailPage } from '@/lib/catalog'
import { getSuggestedReviewers, type SuggestedReviewer } from '@/lib/feed'
import { logWarn } from '@/lib/log'
import { usePlayer } from '@/lib/player'
import type { SongCardModel } from '@/lib/types'

const SONGS = 5
const PEOPLE = 3

/**
 * Beside the feed on wide screens: what's trending, and people to follow.
 * Extras, so either one simply isn't there when it fails or has nothing.
 */
export function HomeAside() {
  const { user } = useAuth()
  const player = usePlayer()
  const [songs, setSongs] = useState<SongCardModel[] | null>(null)
  const [people, setPeople] = useState<SuggestedReviewer[]>([])

  useEffect(() => {
    if (!user) return
    let cancelled = false
    getRailPage('trending', user.id, 0)
      .then((page) => !cancelled && setSongs(page.items.slice(0, SONGS)))
      .catch((err: unknown) => {
        logWarn('home', 'trending failed', { error: err })
        if (!cancelled) setSongs([])
      })
    getSuggestedReviewers(PEOPLE * 4)
      .then(async (found) => {
        const others = found.filter((p) => p.id !== user.id)
        const states = await getFollowStates(user.id, others.map((p) => p.id))
        const fresh = others.filter((p) => (states.get(p.id) ?? 'none') === 'none')
        if (!cancelled) setPeople(fresh.slice(0, PEOPLE))
      })
      .catch((err: unknown) => logWarn('home', 'suggestions failed', { error: err }))
    return () => {
      cancelled = true
    }
  }, [user])

  return (
    <aside aria-label="Discover" className="sticky top-[calc(var(--topbar-h,68px)+8px)] flex flex-col gap-4 self-start">
      {(songs === null || songs.length > 0) && (
        <Card as="section" padding="none" className="p-4 pb-2" aria-labelledby="aside-trending">
          <SectionHeader id="aside-trending" title="Trending" seeAll={{ to: '/explore/trending' }} />
          <ol className="mt-2 flex flex-col">
            {songs === null
              ? Array.from({ length: SONGS }, (_, i) => (
                  <li key={i} className="flex h-14 items-center gap-3" aria-hidden>
                    <Skeleton className="size-10 rounded-thumb" />
                    <Skeleton className="h-3 w-32" />
                  </li>
                ))
              : songs.map((s, i) => {
                  const mine = player.current?.id === s.id
                  return (
                    <li key={s.id} className="group flex h-14 items-center gap-3">
                      <button
                        type="button"
                        onClick={() => (mine ? player.toggle() : player.playQueue(songs, i))}
                        aria-label={mine && player.isPlaying ? `Pause ${s.title}` : `Play ${s.title}`}
                        className="relative size-10 shrink-0 overflow-hidden rounded-thumb"
                      >
                        <Artwork src={s.coverUrl} seed={s.id} className="size-full rounded-thumb" />
                        <span
                          className={`absolute inset-0 grid place-items-center bg-black/55 text-white transition-opacity duration-200 ease-soft group-focus-within:opacity-100 group-hover:opacity-100 ${mine ? 'opacity-100' : 'opacity-0'}`}
                        >
                          {mine && player.loading ? (
                            <Loader2 className="size-4 animate-spin" aria-hidden />
                          ) : mine && player.isPlaying ? (
                            <Pause className="size-4 fill-current" strokeWidth={0} aria-hidden />
                          ) : (
                            <Play className="size-4 fill-current" strokeWidth={0} aria-hidden />
                          )}
                        </span>
                      </button>
                      <Link to={`/song/${s.id}`} className="flex min-w-0 flex-1 flex-col">
                        <span
                          dir="auto"
                          className="truncate text-[13.5px] font-semibold leading-snug transition-colors duration-200 ease-soft group-hover:text-accent"
                        >
                          {s.title}
                        </span>
                        <span dir="auto" className="truncate text-meta text-muted-foreground">
                          {s.artistName}
                        </span>
                      </Link>
                    </li>
                  )
                })}
          </ol>
        </Card>
      )}

      {people.length > 0 && (
        <Card as="section" padding="none" className="p-4 pb-2" aria-labelledby="aside-people">
          <SectionHeader id="aside-people" title="People to follow" />
          <ul className="mt-2 flex flex-col">
            {people.map((p) => {
              const name = p.displayName || p.username || 'Listener'
              return (
                <li key={p.id} className="flex h-14 items-center gap-3">
                  <Link to={`/profile/${p.id}`} className="flex min-w-0 flex-1 items-center gap-3">
                    <PersonAvatar name={name} url={p.avatarUrl} className="size-10" />
                    <span className="flex min-w-0 flex-col">
                      <span dir="auto" className="truncate text-[13.5px] font-semibold leading-snug">
                        {name}
                      </span>
                      <span className="truncate text-meta text-muted-foreground">
                        {p.reviewCount} {p.reviewCount === 1 ? 'review' : 'reviews'}
                      </span>
                    </span>
                  </Link>
                  <UserFollowButton personId={p.id} state="none" size="sm" />
                </li>
              )
            })}
          </ul>
        </Card>
      )}
    </aside>
  )
}
