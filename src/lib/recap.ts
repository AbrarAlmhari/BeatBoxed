import { supabase } from './supabase'
import { trackKey } from './catalog'
import type { SongCardModel } from './types'

/** Your month in music, worked out from your own ratings. */

/** Fewer ratings than this isn't much of a month. */
export const RECAP_MIN = 3

/** A calendar month where the person is, as "2026-12". */
export type MonthKey = string

export const monthKey = (d: Date): MonthKey => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`

/** "2026-12", or null for anything that isn't a month up to this one. */
export function parseMonth(raw: string | null): MonthKey | null {
  if (!raw || !/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) return null
  return raw <= monthKey(new Date()) ? raw : null
}

function startOf(month: MonthKey) {
  const [y, m] = month.split('-').map(Number)
  return new Date(y, m - 1, 1)
}

export function shiftMonth(month: MonthKey, by: number): MonthKey {
  const d = startOf(month)
  return monthKey(new Date(d.getFullYear(), d.getMonth() + by, 1))
}

/** "December", with the year when it isn't this one. */
export function monthName(month: MonthKey) {
  const d = startOf(month)
  const thisYear = d.getFullYear() === new Date().getFullYear()
  return new Intl.DateTimeFormat('en', { month: 'long', year: thisYear ? undefined : 'numeric' }).format(d)
}

export type RecapSong = SongCardModel & { rating: number; day: number }
export type Recap = {
  month: MonthKey
  /** Best rated first, then newest. Each track once. */
  songs: RecapSong[]
  total: number
  average: number
  artists: number
  topArtist: { id: string | null; name: string; count: number; average: number; coverUrl: string | null } | null
  /** Ratings on each day of the month, first to last. */
  days: number[]
  /** Ratings the month before, for comparison. */
  before: number
}

type Row = {
  rating: number
  created_at: string
  songs: {
    id: string
    title: string
    artist_id: string | null
    album_id: string | null
    artists: { name: string } | null
    albums: { cover_url: string | null; title: string | null } | null
  } | null
}

function client() {
  if (!supabase) throw new Error('Supabase is not configured')
  return supabase
}

export async function countRatings(userId: string, month: MonthKey): Promise<number> {
  const { count, error } = await client()
    .from('reviews')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .gte('created_at', startOf(month).toISOString())
    .lt('created_at', startOf(shiftMonth(month, 1)).toISOString())
  if (error) throw error
  return count ?? 0
}

export async function getRecap(userId: string, month: MonthKey): Promise<Recap> {
  const [{ data, error }, before] = await Promise.all([
    client()
      .from('reviews')
      .select('rating, created_at, songs(id, title, artist_id, album_id, artists(name), albums(cover_url, title))')
      .eq('user_id', userId)
      .gte('rating', 1)
      .gte('created_at', startOf(month).toISOString())
      .lt('created_at', startOf(shiftMonth(month, 1)).toISOString())
      .order('created_at', { ascending: false })
      .limit(1000),
    countRatings(userId, shiftMonth(month, -1)),
  ])
  if (error) throw error

  const rated = ((data ?? []) as unknown as Row[]).flatMap(({ rating, created_at, songs: s }): RecapSong[] =>
    s
      ? [
          {
            id: s.id,
            title: s.title,
            artistId: s.artist_id,
            artistName: s.artists?.name ?? 'Unknown artist',
            albumId: s.album_id,
            albumTitle: s.albums?.title ?? null,
            coverUrl: s.albums?.cover_url ?? null,
            ratingAvg: null,
            reviewCount: 0,
            rating,
            day: new Date(created_at).getDate(),
          },
        ]
      : []
  )

  const days = Array<number>(new Date(startOf(month).getFullYear(), startOf(month).getMonth() + 1, 0).getDate()).fill(0)
  for (const s of rated) days[s.day - 1] += 1

  const artists = new Map<string, { id: string | null; name: string; count: number; sum: number; coverUrl: string | null }>()
  for (const s of rated) {
    const key = s.artistId ?? s.artistName
    const a = artists.get(key) ?? { id: s.artistId ?? null, name: s.artistName, count: 0, sum: 0, coverUrl: s.coverUrl }
    a.count += 1
    a.sum += s.rating
    artists.set(key, a)
  }
  const top = [...artists.values()].sort((a, b) => b.count - a.count || b.sum / b.count - a.sum / a.count)[0]

  const seen = new Set<string>()
  const songs = rated
    .filter((s) => !seen.has(trackKey(s)) && seen.add(trackKey(s)))
    .sort((a, b) => b.rating - a.rating)

  return {
    month,
    songs,
    total: rated.length,
    average: rated.length ? rated.reduce((n, s) => n + s.rating, 0) / rated.length : 0,
    artists: artists.size,
    // Once each isn't a favourite.
    topArtist: top && top.count >= 2 ? { ...top, average: top.sum / top.count } : null,
    days,
    before,
  }
}

/* ------------------------------------------- the reminder on Home */

const SEEN = 'beatboxed:recap-seen'

/** Last month, during the first week of a new one, until it's opened or closed. */
export function recapToOffer(now = new Date()): MonthKey | null {
  if (now.getDate() > 7) return null
  const last = shiftMonth(monthKey(now), -1)
  try {
    return localStorage.getItem(SEEN) === last ? null : last
  } catch {
    return null
  }
}

export function markRecapSeen(month: MonthKey) {
  try {
    if ((localStorage.getItem(SEEN) ?? '') < month) localStorage.setItem(SEEN, month)
  } catch {
    // Private browsing: it may be offered again.
  }
}
