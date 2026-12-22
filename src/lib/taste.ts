import { supabase } from './supabase'
import { trackKey } from './catalog'

/**
 * Taste match: how closely two people rate the same songs. Worked out here
 * from ratings the viewer may already see (the reviews RLS), so a private
 * account's match only ever shows to people it let in.
 */

/** Fewer songs in common than this is chance, not taste. */
export const TASTE_MIN = 3

export type RatedSong = {
  id: string
  title: string
  artistId: string | null
  artistName: string
  coverUrl: string | null
  rating: number
}
export type SharedSong = Omit<RatedSong, 'rating'> & { mine: number; theirs: number }
export type TasteMatch = { percent: number; songs: SharedSong[] }

type Row = {
  rating: number
  songs: {
    id: string
    title: string
    artist_id: string | null
    artists: { name: string } | null
    albums: { cover_url: string | null } | null
  } | null
}

async function ratingsOf(userId: string): Promise<RatedSong[]> {
  if (!supabase) throw new Error('Supabase is not configured')
  const { data, error } = await supabase
    .from('reviews')
    .select('rating, songs(id, title, artist_id, artists(name), albums(cover_url))')
    .eq('user_id', userId)
    .gte('rating', 1)
    .order('created_at', { ascending: false })
    .limit(1000)
  if (error) throw error
  return ((data ?? []) as unknown as Row[]).flatMap(({ rating, songs: s }) =>
    s
      ? {
          id: s.id,
          title: s.title,
          artistId: s.artist_id,
          artistName: s.artists?.name ?? 'Unknown artist',
          coverUrl: s.albums?.cover_url ?? null,
          rating,
        }
      : []
  )
}

/** How much a gap in stars counts as agreeing: 0 apart is 100%, 1 is 75%. */
const AGREE = [1, 0.75, 0.35, 0.1, 0]

/**
 * The match, or null under TASTE_MIN songs in common. The same track on two
 * releases counts as one song, by its newest rating.
 */
export function matchTaste(mine: RatedSong[], theirs: RatedSong[]): TasteMatch | null {
  const byTrack = new Map<string, RatedSong>()
  for (const s of mine) if (!byTrack.has(trackKey(s))) byTrack.set(trackKey(s), s)
  const songs: SharedSong[] = []
  const used = new Set<string>()
  for (const { rating, ...song } of theirs) {
    const key = trackKey(song)
    const own = byTrack.get(key)
    if (!own || used.has(key)) continue
    used.add(key)
    songs.push({ ...song, mine: own.rating, theirs: rating })
  }
  if (songs.length < TASTE_MIN) return null
  const score = songs.reduce((n, s) => n + (AGREE[Math.abs(s.mine - s.theirs)] ?? 0), 0) / songs.length
  // Shared favourites first, the biggest disagreements last.
  songs.sort((a, b) => Math.abs(a.mine - a.theirs) - Math.abs(b.mine - b.theirs) || b.mine + b.theirs - (a.mine + a.theirs))
  return { percent: Math.round(score * 100), songs }
}

export async function getTasteMatch(viewerId: string, userId: string): Promise<TasteMatch | null> {
  const [mine, theirs] = await Promise.all([ratingsOf(viewerId), ratingsOf(userId)])
  return matchTaste(mine, theirs)
}
