import { failureDetails } from './functionError'
import { supabase } from './supabase'
import { getNotificationPrefs } from './settings'
import type {
  ArtistCardModel,
  LyricMatch,
  LyricsResult,
  ReviewWithAuthor,
  SearchMode,
  SearchResults,
  SongCardModel,
  SongDetail,
  ProfileDetail,
  ReviewWithSong,
  PersonCardModel,
  FollowState,
  FollowRequest,
  UnifiedResults,
  NotificationRow,
  Announcement,
  UpdateItem,
  NotificationCenter,
} from './types'
import { RAIL_SIZE, RAIL_LIST_POOL as LIST_POOL, RAIL_PAGE_SIZE, SPOTIFY_TOPUP_THRESHOLD as REMOTE_TOPUP_THRESHOLD, SPOTIFY_TOPUP_TIMEOUT_MS, AVATAR_MAX_BYTES, AVATAR_TYPES } from './config'
export { RAIL_SIZE, RAIL_PAGE_SIZE, AVATAR_MAX_BYTES, AVATAR_TYPES }
import { logError, logWarn } from './log'
import { clearFeedCache } from './feedCache'

/**
 * Every read the Home and Explore screens make. Replaces the old mockData.ts —
 * catalog rows are cached into our own tables by the spotify-search Edge
 * Function, so the UI only ever sees our schema, never Spotify's payload.
 */

/**
 * PostgREST returns a single object for a many-to-one embed, but supabase-js
 * types it as an array. Accept both and normalise with one().
 */
type Rel<T> = T | T[] | null
const one = <T,>(v: Rel<T> | undefined): T | null =>
  Array.isArray(v) ? (v[0] ?? null) : (v ?? null)

type SongRow = {
  id: string
  title: string
  genre: string | null
  album_id?: string | null
  artist_id: string
  artists: Rel<{ name: string }>
  albums: Rel<{ cover_url: string | null; title?: string | null }>
}

const SONG_SELECT =
  'id, title, genre, artist_id, album_id, artists(name), albums(cover_url, title)'

function toCardModel(
  row: SongRow,
  stats?: { avg: number | null; count: number }
): SongCardModel {
  return {
    id: row.id,
    title: row.title,
    artistName: one(row.artists)?.name ?? 'Unknown artist',
    coverUrl: one(row.albums)?.cover_url ?? null,
    albumTitle: one(row.albums)?.title ?? null,
    ratingAvg: stats?.avg ?? null,
    reviewCount: stats?.count ?? 0,
    artistId: row.artist_id ?? null,
    albumId: row.album_id ?? null,
  }
}

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured')
  return supabase
}

/**
 * Review aggregates for a set of songs.
 *
 * Read through song_rating_stats(), a security definer function that returns
 * only the average and the count. It used to fetch raw review rows and
 * average them here, which stopped being correct once account privacy landed
 * in 0022: a private user's reviews are hidden from everyone but their
 * accepted followers, so a client-side average would silently drop them from every
 * song's score. Their ratings still count — anonymously — and no caller ever
 * receives the rows behind the number.
 *
 * This is the aggregate behind every song card in the app, via decorate().
 */
async function ratingsFor(songIds: string[]) {
  const stats = new Map<string, { avg: number | null; count: number }>()
  if (songIds.length === 0) return stats

  const { data, error } = await requireClient().rpc('song_rating_stats', {
    song_ids: songIds,
  })

  if (error) {
    // pre-0022: fall back to the old client-side aggregate so a checkout
    // ahead of the database still renders. Delete once 0022 is applied.
    if (error.code === 'PGRST202') return ratingsForClientSide(songIds)
    throw error
  }

  for (const row of (data ?? []) as {
    song_id: string
    rating_avg: number | string | null
    review_count: number | string
  }[]) {
    stats.set(row.song_id, {
      // numeric comes back as a string from PostgREST.
      avg: row.rating_avg == null ? null : Number(row.rating_avg),
      count: Number(row.review_count),
    })
  }
  return stats
}

/** The pre-0022 path. Only reachable when song_rating_stats() is missing. */
async function ratingsForClientSide(songIds: string[]) {
  const stats = new Map<string, { avg: number | null; count: number }>()
  const { data, error } = await requireClient()
    .from('reviews')
    .select('song_id, rating')
    .in('song_id', songIds)
  if (error) throw error

  const buckets = new Map<string, number[]>()
  for (const r of data ?? []) {
    const list = buckets.get(r.song_id) ?? []
    list.push(r.rating)
    buckets.set(r.song_id, list)
  }
  for (const [songId, ratings] of buckets) {
    stats.set(songId, {
      avg: ratings.reduce((a, b) => a + b, 0) / ratings.length,
      count: ratings.length,
    })
  }
  return stats
}

/**
 * The same track can be cached more than once: one row per release it's on
 * (an album and its deluxe edition each have their own Spotify id). Lists
 * show it once. Same title by the same artist counts as the same track,
 * ignoring case, spacing and labels that only name the edition ("- 2005
 * Remaster", "(Deluxe)"). A live, acoustic or remixed version stays separate.
 */
const EDITION =
  /remaster|deluxe|single version|album version|original version|lp version|\bmono\b|\bstereo\b|bonus track|anniversary|expanded|explicit|clean version/i
const OTHER_TAKE = /\b(live|acoustic|remix|mix|demo|instrumental|karaoke|cover|sped up|slowed)\b/i
const isEdition = (label: string) => EDITION.test(label) && !OTHER_TAKE.test(label)

function withoutEdition(title: string) {
  const bare = title
    .replace(/[([][^)\]]*[)\]]/g, (part) => (isEdition(part) ? '' : part))
    .replace(/\s[-–]\s[^-–]*$/, (part) => (isEdition(part) ? '' : part))
  // A song whose whole title reads as a label keeps it.
  return bare.trim() ? bare : title
}

export function trackKey(song: Pick<SongCardModel, 'title' | 'artistId' | 'artistName'>) {
  const title = withoutEdition(song.title).toLowerCase().replace(/\s+/g, ' ').trim()
  return `${title}|${song.artistId ?? song.artistName.toLowerCase().trim()}`
}

/**
 * Each track once, where it first appears in the list. Of its copies, the
 * one with the most reviews is kept, so its rating shows; ties keep the
 * first. Nothing in the database changes.
 */
export function dedupeSongs<T extends SongCardModel>(songs: T[]): T[] {
  const best = new Map<string, T>()
  for (const s of songs) {
    const key = trackKey(s)
    const kept = best.get(key)
    if (!kept || s.reviewCount > kept.reviewCount) best.set(key, s)
  }
  const out: T[] = []
  const placed = new Set<string>()
  for (const s of songs) {
    const key = trackKey(s)
    if (placed.has(key)) continue
    placed.add(key)
    out.push(best.get(key)!)
  }
  return out
}

/** Extra rows read for a rail, so it's still full once copies are dropped. */
const DUPLICATE_SLACK = 8

async function decorate(rows: SongRow[]): Promise<SongCardModel[]> {
  const stats = await ratingsFor(rows.map((r) => r.id))
  return rows.map((r) => toCardModel(r, stats.get(r.id)))
}

export type RailId = 'trending' | 'for-you' | 'recent'

/** Recently viewed as the rail shows it: the start of the full list. */
export async function getRecentlyViewedRail(userId: string) {
  return dedupeSongs(await getRecentlyViewed(userId, LIST_POOL)).slice(0, RAIL_SIZE)
}

/**
 * One page of a rail's full list, for its "See all" page, in the rail's
 * order. Trending pages through the database; For You and Recently viewed
 * are worked out once (LIST_POOL songs, the same computation as the rail)
 * and paged from that. For You falls back to Trending when there's nothing
 * to personalise from yet, as the rail does.
 */
const poolCache = new Map<string, Promise<SongCardModel[]>>()
export async function getRailPage(
  rail: RailId,
  userId: string | undefined,
  offset: number,
  fresh = false
): Promise<{ items: SongCardModel[]; hasMore: boolean }> {
  if (rail === 'trending' || !userId) {
    const items = await withRetry(() => fetchTrending(RAIL_PAGE_SIZE + 1, offset))
    // Copies on this page are dropped here; RailList drops any that land
    // on different pages.
    return { items: dedupeSongs(items.slice(0, RAIL_PAGE_SIZE)), hasMore: items.length > RAIL_PAGE_SIZE }
  }
  const key = `${rail}:${userId}`
  if (fresh || !poolCache.has(key)) {
    const pool =
      rail === 'recent'
        ? withRetry(() => getRecentlyViewed(userId, LIST_POOL)).then(dedupeSongs)
        : withRetry(() => fetchForYou(userId, LIST_POOL)).then(dedupeSongs)
    poolCache.set(key, pool)
    pool.catch(() => poolCache.delete(key))
  }
  const pool = await poolCache.get(key)!
  if (rail === 'for-you' && pool.length === 0) return getRailPage('trending', userId, offset)
  return {
    items: pool.slice(offset, offset + RAIL_PAGE_SIZE),
    hasMore: offset + RAIL_PAGE_SIZE < pool.length,
  }
}

/** The song rails on Explore's browse view (they used to be Home). */
export type ExploreRails = {
  recentlyViewed: SongCardModel[]
  trending: SongCardModel[]
  forYou: SongCardModel[]
}

/**
 * Trending: most popular of what we've cached.
 *
 * `popularity` is Deezer's rank, stored at cache time — Spotify withholds its
 * own popularity figure from this app and blocks every chart endpoint. Rows
 * Deezer couldn't match keep null and sort last, falling back to recency.
 *
 * This ranks only songs already in our cache, so it's "most popular of what
 * Beatboxed knows about", not a global chart. Review counts and averages are
 * unchanged elsewhere; they just no longer drive this rail.
 */
async function fetchTrending(limit = RAIL_SIZE, offset = 0): Promise<SongCardModel[]> {
  const { data, error } = await requireClient()
    .from('songs')
    .select(SONG_SELECT)
    .order('popularity', { ascending: false, nullsFirst: false })
    .order('cached_at', { ascending: false })
    // A final tie-break, so equal rows can't swap places between the rail
    // and its full list, or between pages.
    .order('id', { ascending: true })
    .range(offset, offset + limit - 1)
  if (error) throw error

  return decorate((data ?? []) as unknown as SongRow[])
}

/** Records that this user opened a song. Best-effort: never blocks the page. */
export async function recordSongView(songId: string, userId: string) {
  const { error } = await requireClient()
    .from('song_views')
    .upsert(
      { user_id: userId, song_id: songId, viewed_at: new Date().toISOString() },
      { onConflict: 'user_id,song_id' }
    )
  if (error) logWarn('catalog', 'could not record song view', { error: error.message })
}

/**
 * Marks a song as actually listened to. Called once per song per session,
 * after the play passes the "this wasn't a skip" bar the player enforces.
 *
 * Upsert, so replaying moves the timestamp rather than adding a row.
 * position_seconds is no longer written: every play starts from the
 * beginning, so there is no resume point to keep (the column stays, unused).
 * Best-effort: a failure here must never interrupt playback.
 */
export async function recordPlay(userId: string, songId: string) {
  const { error } = await requireClient().from('play_history').upsert(
    {
      user_id: userId,
      song_id: songId,
      played_at: new Date().toISOString(),
    },
    { onConflict: 'user_id,song_id' }
  )
  if (error) logWarn('catalog', 'could not record play', { error: error.message })
}

/**
 * Recently Viewed: songs this user opened (song_views) or played
 * (play_history), newest first, each song once.
 *
 * The two tables stay separate on purpose — opening a page and listening
 * are different signals, and For You reads only the first — so they're
 * merged here, taking each song's latest timestamp from either source.
 *
 * The catalog also holds genuine duplicate rows for the same recording
 * (single vs album release), so the same title by the same artist is
 * collapsed to its most recent row. That means over-fetching and trimming.
 */
export async function getRecentlyViewed(
  userId: string,
  limit = 12
): Promise<SongCardModel[]> {
  const client = requireClient()
  const [views, plays] = await Promise.all([
    client
      .from('song_views')
      .select(`viewed_at, songs(${SONG_SELECT})`)
      .eq('user_id', userId)
      .order('viewed_at', { ascending: false })
      .order('song_id', { ascending: true })
      .limit(limit * 4),
    client
      .from('play_history')
      .select(`played_at, songs(${SONG_SELECT})`)
      .eq('user_id', userId)
      .order('played_at', { ascending: false })
      .order('song_id', { ascending: true })
      .limit(limit * 4),
  ])
  if (views.error) throw views.error
  if (plays.error) throw plays.error

  type Seen = { at: string; songs: Rel<SongRow> }
  const all: Seen[] = [
    ...((views.data ?? []) as unknown as { viewed_at: string; songs: Rel<SongRow> }[]).map(
      (r) => ({ at: r.viewed_at, songs: r.songs })
    ),
    ...((plays.data ?? []) as unknown as { played_at: string; songs: Rel<SongRow> }[]).map(
      (r) => ({ at: r.played_at, songs: r.songs })
    ),
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))

  const seen = new Set<string>()
  const picked: SongRow[] = []
  for (const row of all) {
    const song = one(row.songs)
    if (!song) continue
    const signature = `${song.title.trim().toLowerCase()}|${
      one(song.artists)?.name.trim().toLowerCase() ?? ''
    }`
    if (seen.has(song.id) || seen.has(signature)) continue
    seen.add(song.id)
    seen.add(signature)
    picked.push(song)
    if (picked.length >= limit) break
  }

  return decorate(picked)
}

/**
 * For You: in-catalog affinity.
 *
 * Seeds are the songs this user has engaged with deliberately — reviewed, or
 * opened the detail page for — plus any artists they follow. From those we
 * take the artists and genres and surface *other* cached songs matching them,
 * ranked by popularity.
 *
 * Deliberately not using raw search queries: typing something and never
 * opening it is weak evidence of taste. A song view means they went past the
 * results list.
 *
 * Spotify's own similarity endpoints are all blocked for this app
 * (/recommendations 404, /related-artists and /audio-features 403), so this
 * matches within our own cache rather than asking anyone what "similar" means.
 */
async function fetchForYou(
  userId: string,
  limit = 12
): Promise<SongCardModel[]> {
  const client = requireClient()

  const [reviewed, viewed, follows] = await Promise.all([
    client.from('reviews').select('song_id').eq('user_id', userId),
    client
      .from('song_views')
      .select('song_id')
      .eq('user_id', userId)
      .order('viewed_at', { ascending: false })
      .order('song_id', { ascending: true })
      .limit(40),
    client.from('follows').select('artist_id').eq('user_id', userId),
  ])
  if (reviewed.error) throw reviewed.error
  if (viewed.error) throw viewed.error
  if (follows.error) throw follows.error

  const seedSongIds = [
    ...new Set([
      ...(reviewed.data ?? []).map((r) => r.song_id),
      ...(viewed.data ?? []).map((v) => v.song_id),
    ]),
  ]
  const followedArtistIds = (follows.data ?? []).map((f) => f.artist_id)

  if (seedSongIds.length === 0 && followedArtistIds.length === 0) return []

  // What those seed songs are made of: which artists, which genres.
  const seedArtistIds = new Set(followedArtistIds)
  const seedGenres = new Set<string>()
  if (seedSongIds.length > 0) {
    const { data: seeds, error } = await client
      .from('songs')
      .select('artist_id, genre')
      .in('id', seedSongIds)
    if (error) throw error
    for (const row of seeds ?? []) {
      if (row.artist_id) seedArtistIds.add(row.artist_id)
      if (row.genre) seedGenres.add(row.genre)
    }
  }
  if (seedArtistIds.size === 0 && seedGenres.size === 0) return []

  // Same artist first, then same genre — a second track by an artist you
  // reviewed is a safer recommendation than any song sharing its genre.
  // Both asked at once rather than one after the other.
  const [byArtist, byGenre] = await Promise.all([
    seedArtistIds.size
      ? client
          .from('songs')
          .select(SONG_SELECT)
          .in('artist_id', [...seedArtistIds])
          .order('popularity', { ascending: false, nullsFirst: false })
          .order('id', { ascending: true })
          .limit(limit * 3)
      : Promise.resolve({ data: [], error: null }),
    seedGenres.size
      ? client
          .from('songs')
          .select(SONG_SELECT)
          .in('genre', [...seedGenres])
          .order('popularity', { ascending: false, nullsFirst: false })
          .order('id', { ascending: true })
          .limit(limit * 3)
      : Promise.resolve({ data: [], error: null }),
  ])
  if (byArtist.error) throw byArtist.error
  if (byGenre.error) throw byGenre.error

  const seen = new Set(seedSongIds) // don't recommend what they already know
  const perArtist = new Map<string, number>()
  const signatures = new Set<string>()
  const picked: SongRow[] = []

  /**
   * 74% of cached songs have no genre (user searches don't tag one), so
   * without a per-artist cap a single reviewed artist floods the whole rail
   * with their back catalogue. Three each keeps it recognisable but varied.
   */
  const MAX_PER_ARTIST = 3

  const consider = (row: SongRow) => {
    if (picked.length >= limit) return
    if (seen.has(row.id)) return

    // The catalog holds the same track under several Spotify ids (single vs
    // album release), which would otherwise show as visible duplicates.
    const signature = `${row.title.trim().toLowerCase()}|${row.artist_id}`
    if (signatures.has(signature)) return

    const count = perArtist.get(row.artist_id) ?? 0
    if (count >= MAX_PER_ARTIST) return

    seen.add(row.id)
    signatures.add(signature)
    perArtist.set(row.artist_id, count + 1)
    picked.push(row)
  }

  for (const row of (byArtist.data ?? []) as unknown as SongRow[]) consider(row)
  for (const row of (byGenre.data ?? []) as unknown as SongRow[]) consider(row)

  // Still thin — top up with popular songs they haven't seen, so the rail is
  // never half-empty just because their taste is narrow.
  if (picked.length < limit) {
    const { data: popular, error } = await client
      .from('songs')
      .select(SONG_SELECT)
      .order('popularity', { ascending: false, nullsFirst: false })
      .order('id', { ascending: true })
      .limit(limit * 4)
    if (error) throw error
    for (const row of (popular ?? []) as unknown as SongRow[]) consider(row)
  }

  return decorate(picked)
}

/**
 * One retry after a short pause, for the rails: a single dropped or slow
 * request used to blank the whole browse view until someone tapped Retry.
 */
async function withRetry<T>(load: () => Promise<T>, pauseMs = 700): Promise<T> {
  try {
    return await load()
  } catch (err) {
    logWarn('catalog', 'retrying after', { error: err })
    await new Promise((r) => setTimeout(r, pauseMs))
    return load()
  }
}

/**
 * The three rails load side by side, not one after another, and each can
 * fail on its own: only Trending failing (after a retry) shows the error.
 * Recently viewed fails quietly to an empty row; For You falls back to
 * Trending, the same as when there's nothing to personalise from yet.
 */
export async function getExploreRails(userId?: string): Promise<ExploreRails> {
  const [trending, recent, personal] = await Promise.allSettled([
    withRetry(() => fetchTrending(RAIL_SIZE + DUPLICATE_SLACK, 0)).then((l) => dedupeSongs(l).slice(0, RAIL_SIZE)),
    userId ? withRetry(() => getRecentlyViewedRail(userId)) : Promise.resolve([]),
    userId ? withRetry(() => fetchForYou(userId, LIST_POOL)).then((l) => dedupeSongs(l).slice(0, RAIL_SIZE)) : Promise.resolve([]),
  ])
  if (trending.status === 'rejected') throw trending.reason

  if (recent.status === 'rejected') logWarn('catalog', 'could not load recently viewed', { error: recent.reason })
  if (personal.status === 'rejected') logWarn('catalog', 'could not load For You', { error: personal.reason })

  const recentlyViewed = recent.status === 'fulfilled' ? recent.value : []
  const forYou = personal.status === 'fulfilled' && personal.value.length > 0 ? personal.value : trending.value
  return { recentlyViewed, trending: trending.value, forYou }
}

/**
 * Distinct genres actually present in the cached catalog. Only the profile
 * editor's favourite-genre picker uses this now: Explore's genre tiles and
 * chips were removed because only seeded songs carry a genre, so they showed
 * a partial picture. The genre column stays for a later charts feature.
 */
export async function getGenres(): Promise<string[]> {
  const { data, error } = await requireClient()
    .from('songs')
    .select('genre')
    .not('genre', 'is', null)
  if (error) throw error

  return [...new Set((data ?? []).map((r) => r.genre as string))].sort()
}

export const popularSearches = [
  'Radiohead',
  'dream pop',
  'Fairuz',
  'Tame Impala',
  'lo-fi',
  'Amr Diab',
]

/** Same columns, but inner-joined so we can filter on the artist's name. */
const SONG_SELECT_BY_ARTIST =
  'id, title, genre, artist_id, album_id, artists!inner(name), albums(cover_url, title)'

/**
 * Mirrors normalize_search_text() (0051, first in 0024). Both sides have
 * to agree or a query will never match the column it is compared against.
 */
export function normalizeSearch(input: string) {
  return (
    input
      .toLowerCase()
      .replace(/['’`]/g, '')
      // Arabic as people type it: no diacritics (tashkeel) or tatweel,
      // أ إ آ read as ا, ى as ي.
      .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
      .replace(/[\u0623\u0625\u0622]/g, '\u0627')
      .replace(/\u0649/g, '\u064A')
      // Letters and digits in any script; everything else is a space.
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
  )
}

/**
 * Orders results so the closest match leads, keeping the server's
 * popularity order inside each group:
 *
 *   0. the title is exactly what was typed
 *   1. the title alone contains every word
 *   2. the title and artist together contain every word
 *
 * A stable sort by (group, original index) preserves popularity within a
 * group, which is why the rows aren't re-sorted by any other key here.
 */
function rankSongMatches(words: string[], rows: SongRow[]): SongRow[] {
  if (words.length === 0) return rows
  const typed = words.join(' ')

  const group = (row: SongRow) => {
    const title = normalizeSearch(row.title)
    if (title === typed) return 0
    if (words.every((w) => title.includes(w))) return 1
    return 2
  }

  return rows
    .map((row, index) => ({ row, index, group: group(row) }))
    .sort((a, b) => a.group - b.group || a.index - b.index)
    .map((entry) => entry.row)
}

/**
 * Finds songs by title, artist, or any mix of the two.
 *
 * Every word has to appear somewhere in the song's search_text — its title
 * and artist name combined — so word order doesn't matter and a query can
 * span both. One query rather than the two this used to run; the words are
 * ANDed server-side and each ILIKE is served by the trigram index.
 *
 * The words come from normalizeSearch(), which strips everything that isn't
 * alphanumeric, so nothing reaching the LIKE pattern can be a wildcard.
 */
async function localSongs(query: string, genre: string | null) {
  const client = requireClient()
  const words = normalizeSearch(query).split(' ').filter(Boolean)

  let q = client
    .from('songs')
    .select(SONG_SELECT)
    .order('popularity', { ascending: false, nullsFirst: false })
    .limit(40)
  if (genre) q = q.eq('genre', genre)
  for (const word of words) q = q.ilike('search_text', `%${word}%`)

  const { data, error } = await q
  if (error) {
    // pre-0024: no search_text column. Fall back to the old title/artist
    // pair so a checkout ahead of the database still searches, just without
    // mixed-query support. Delete once 0024 is applied.
    if (error.code === '42703') return localSongsLegacy(query, genre)
    throw error
  }

  return rankSongMatches(words, (data ?? []) as unknown as SongRow[])
}

/** The pre-0024 path: whole query against the title, then against the artist. */
async function localSongsLegacy(query: string, genre: string | null) {
  const client = requireClient()

  const byTitleQuery = () => {
    let q = client.from('songs').select(SONG_SELECT).limit(40)
    if (genre) q = q.eq('genre', genre)
    return q
  }

  if (!query) {
    const { data, error } = await byTitleQuery()
    if (error) throw error
    return (data ?? []) as unknown as SongRow[]
  }

  const byArtistQuery = () => {
    let q = client.from('songs').select(SONG_SELECT_BY_ARTIST).limit(40)
    if (genre) q = q.eq('genre', genre)
    return q.ilike('artists.name', `%${query}%`)
  }

  const [titleRes, artistRes] = await Promise.all([
    byTitleQuery().ilike('title', `%${query}%`),
    byArtistQuery(),
  ])
  if (titleRes.error) throw titleRes.error
  if (artistRes.error) throw artistRes.error

  const merged = new Map<string, SongRow>()
  for (const row of [
    ...((titleRes.data ?? []) as unknown as SongRow[]),
    ...((artistRes.data ?? []) as unknown as SongRow[]),
  ]) {
    merged.set(row.id, row)
  }
  return [...merged.values()]
}

async function localArtists(query: string, genre: string | null) {
  let q = requireClient()
    .from('artists')
    // genre_buckets is 0031's computed field, so it isn't in the generated row.
    .select('id, name, image_url, genres, genre_buckets')
    .limit(40)
  if (genre) q = q.contains('genres', [genre])
  if (query) q = q.ilike('name', `%${query}%`)
  const { data, error } = await q
  if (error) throw error
  return (data ?? []).map(
    (a): ArtistCardModel => ({
      id: a.id,
      name: a.name,
      imageUrl: a.image_url,
      genres: a.genres ?? [],
      genreBuckets: (a as unknown as { genre_buckets: string[] | null }).genre_buckets ?? [],
    })
  )
}

type TopUpResult = { ok: boolean; message?: string }

/** The same words whatever went wrong: the details are for the console. */
const SPOTIFY_UNAVAILABLE = 'Spotify search is unavailable right now, showing saved results.'

/**
 * Fire the cache-fill Edge Function.
 *
 * supabase-js attaches the signed-in user's access token to functions.invoke
 * automatically, which is what spotify-search's JWT verification wants — no
 * manual Authorization header needed.
 *
 * Failures are non-fatal (local results still render) but must not be silent:
 * the message is returned so the UI can say the catalog top-up didn't happen.
 */
async function topUpFromSpotify(
  query: string,
  type: 'track' | 'artist'
): Promise<TopUpResult> {
  try {
    // Searches wait on this, so it can't be allowed to hang: past the limit
    // the cached results show with the "unavailable" note.
    const { error } = await requireClient().functions.invoke(
      'spotify-search',
      { body: { q: query, type }, timeout: SPOTIFY_TOPUP_TIMEOUT_MS }
    )
    if (error) {
      logError('catalog', 'spotify-search failed', { error: await failureDetails(error) })
      return { ok: false, message: SPOTIFY_UNAVAILABLE }
    }
    return { ok: true }
  } catch (err) {
    logError('catalog', 'spotify-search unreachable', { error: err })
    return { ok: false, message: SPOTIFY_UNAVAILABLE }
  }
}

/**
 * Local-first: query our cache, and only reach for Spotify when the cache is
 * thin. The single place search behaviour lives.
 */
export async function searchCatalog(
  query: string,
  mode: SearchMode,
  genre: string | null,
  opts: {
    /**
     * Songs mode only. Called with the cached matches before the Spotify
     * top-up starts — only when one is about to run — so a caller can show
     * them and say it's still looking, rather than waiting on Spotify.
     */
    onLocalResults?: (songs: SongCardModel[]) => void
  } = {}
): Promise<SearchResults> {
  const trimmed = query.trim()

  // Rows cached from a user search carry no genre (we don't guess one), so a
  // top-up can never satisfy an active genre filter — skip it and say why
  // rather than firing a request whose results are guaranteed to be hidden.
  const canTopUp = trimmed.length > 0 && genre === null
  const genreBlockedTopUp = trimmed.length > 0 && genre !== null
  let warning: string | undefined

  if (mode === 'artists') {
    let artists = await localArtists(trimmed, genre)
    if (canTopUp && artists.length < REMOTE_TOPUP_THRESHOLD) {
      const top = await topUpFromSpotify(trimmed, 'artist')
      if (top.ok) artists = await localArtists(trimmed, genre)
      else warning = top.message
    } else if (genreBlockedTopUp && artists.length < REMOTE_TOPUP_THRESHOLD) {
      warning = 'Showing cached results only. Clear the genre filter to search Spotify.'
    }
    return { mode: 'artists', artists, warning }
  }

  let rows = await localSongs(trimmed, genre)
  if (canTopUp && rows.length < REMOTE_TOPUP_THRESHOLD) {
    if (mode === 'songs' && opts.onLocalResults) opts.onLocalResults(await decorate(rows))
    const top = await topUpFromSpotify(trimmed, 'track')
    if (top.ok) rows = await localSongs(trimmed, genre)
    else warning = top.message
  } else if (genreBlockedTopUp && rows.length < REMOTE_TOPUP_THRESHOLD) {
    warning = 'Showing cached results only. Clear the genre filter to search Spotify.'
  }

  if (mode === 'lyrics') {
    // lrclib matches a specific track, so lyrics search means: find candidate
    // songs, then ask lyrics-lookup for each and keep the lines that match.
    const lyrics: LyricMatch[] = []
    if (!trimmed) return { mode: 'lyrics', lyrics, warning }

    const client = requireClient()
    const candidates = rows.slice(0, 8)
    const lookups = await Promise.all(
      candidates.map(async (row) => {
        try {
          const { data } = await client.functions.invoke('lyrics-lookup', {
            body: { artist: one(row.artists)?.name ?? '', track: row.title },
          })
          return { row, data }
        } catch {
          return { row, data: null }
        }
      })
    )

    const needle = trimmed.toLowerCase()
    for (const { row, data } of lookups) {
      const plain: string | null = data?.plainLyrics ?? null
      if (!plain) continue
      for (const line of plain.split('\n')) {
        if (line.toLowerCase().includes(needle)) {
          lyrics.push({
            songId: row.id,
            songTitle: row.title,
            artistName: one(row.artists)?.name ?? 'Unknown artist',
            line: line.trim(),
          })
        }
      }
    }
    return { mode: 'lyrics', lyrics, warning }
  }

  return { mode: 'songs', songs: await decorate(rows), warning }
}

/* -------------------------------------------------------------- song detail */

type SongDetailRow = {
  id: string
  title: string
  genre: string | null
  duration_ms: number
  spotify_id: string | null
  artists: Rel<{ id: string; name: string; image_url: string | null }>
  albums: Rel<{
    id: string
    title: string
    cover_url: string | null
    release_date: string | null
  }>
}

/** Null when the id isn't in our cache — callers show a not-found state. */
export async function getSongDetail(id: string): Promise<SongDetail | null> {
  const { data, error } = await requireClient()
    .from('songs')
    .select(
      'id, title, genre, duration_ms, spotify_id, ' +
        'artists(id, name, image_url), ' +
        'albums(id, title, cover_url, release_date)'
    )
    .eq('id', id)
    .maybeSingle()

  // An invalid uuid makes Postgres raise rather than return empty; that's a
  // bad link, not a failure worth surfacing as an error.
  if (error) {
    if (error.code === '22P02') return null
    throw error
  }
  if (!data) return null

  const row = data as unknown as SongDetailRow
  const stats = (await ratingsFor([row.id])).get(row.id)
  const artist = one(row.artists)
  const album = one(row.albums)

  return {
    id: row.id,
    title: row.title,
    genre: row.genre,
    durationMs: row.duration_ms,
    spotifyId: row.spotify_id,
    artist: artist
      ? { id: artist.id, name: artist.name, imageUrl: artist.image_url }
      : null,
    album: album
      ? {
          id: album.id,
          title: album.title,
          coverUrl: album.cover_url,
          releaseDate: album.release_date,
        }
      : null,
    ratingAvg: stats?.avg ?? null,
    reviewCount: stats?.count ?? 0,
  }
}

export type ReviewRow = {
  id: string
  user_id: string
  rating: number
  title: string | null
  body: string | null
  created_at: string
  edited: boolean
  /** PostgREST aggregate embeds come back as [{ count: n }]. */
  review_likes?: { count: number }[]
  review_comments?: { count: number }[]
  profiles: Rel<{
    username: string | null
    display_name: string | null
    avatar_url: string | null
  }>
}

// review_likes and review_comments both reference profiles, which gives
// reviews a second path to that table — PostgREST then rejects a bare
// `profiles(...)` embed as ambiguous (PGRST201). Name the FK to pin it.
export const REVIEW_SELECT =
  'id, user_id, rating, title, body, created_at, edited, ' +
  'profiles!reviews_user_id_fkey(username, display_name, avatar_url), ' +
  'review_likes(count), review_comments(count)'

/**
 * One page of reviews, newest first, plus the true total.
 *
 * The page is partial, so the header's average must NOT be derived from it —
 * use getSongRatingStats() for that. Averaging a 10-row page would show the
 * wrong number as soon as a song has more reviews than fit on one page.
 */
export async function getSongReviews(
  songId: string,
  opts: { limit?: number; offset?: number; viewerId?: string } = {}
): Promise<{ reviews: ReviewWithAuthor[]; total: number }> {
  const limit = opts.limit ?? 10
  const offset = opts.offset ?? 0
  const client = requireClient()

  const { data, error, count } = await client
    .from('reviews')
    .select(REVIEW_SELECT, { count: 'exact' })
    .eq('song_id', songId)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1)
  if (error) throw error

  const rows = (data ?? []) as unknown as ReviewRow[]

  // Which of these the viewer has liked. One extra query beats embedding a
  // filtered relation per row.
  let likedIds = new Set<string>()
  if (opts.viewerId && rows.length > 0) {
    const { data: likes, error: likeErr } = await client
      .from('review_likes')
      .select('review_id')
      .eq('user_id', opts.viewerId)
      .in('review_id', rows.map((r) => r.id))
    if (likeErr) throw likeErr
    likedIds = new Set((likes ?? []).map((l) => l.review_id))
  }

  const reviews = rows.map((r) => toReviewModel(r, likedIds.has(r.id)))
  return { reviews, total: count ?? reviews.length }
}

/** One person's review of a song, or null. */
export async function getMyReview(songId: string, userId: string): Promise<ReviewWithAuthor | null> {
  const { data, error } = await requireClient()
    .from('reviews')
    .select(REVIEW_SELECT)
    .eq('song_id', songId)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  if (!data) return null
  const row = data as unknown as ReviewRow
  const { data: like } = await requireClient()
    .from('review_likes')
    .select('review_id')
    .eq('user_id', userId)
    .eq('review_id', row.id)
    .maybeSingle()
  return toReviewModel(row, Boolean(like))
}

export function toReviewModel(r: ReviewRow, likedByMe: boolean): ReviewWithAuthor {
  const p = one(r.profiles)
  return {
    id: r.id,
    userId: r.user_id,
    rating: r.rating,
    title: r.title,
    body: r.body,
    createdAt: r.created_at,
    edited: r.edited,
    likeCount: r.review_likes?.[0]?.count ?? 0,
    likedByMe,
    commentCount: r.review_comments?.[0]?.count ?? 0,
    author: p
      ? {
          username: p.username,
          displayName: p.display_name,
          avatarUrl: p.avatar_url,
        }
      : null,
  }
}

/** Authoritative rating summary for one song, computed server-side over all rows. */
export async function getSongRatingStats(songId: string) {
  const stats = (await ratingsFor([songId])).get(songId)
  return { ratingAvg: stats?.avg ?? null, reviewCount: stats?.count ?? 0 }
}

/** Strip LRC timestamps: "[00:12.34] line" -> "line". */
function parseLrc(synced: string): string[] {
  return synced
    .split('\n')
    .map((l) => l.replace(/^\s*(\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]\s*)+/, '').trim())
    .filter((l) => l.length > 0)
}

/**
 * Lyrics via the lyrics-lookup Edge Function (lrclib can't be called from the
 * browser). A miss is an empty state, never an error — the function already
 * folds lrclib's 404 and 503 into found:false.
 */
export async function getLyrics(
  artistName: string,
  trackTitle: string
): Promise<LyricsResult> {
  const { data, error } = await requireClient().functions.invoke('lyrics-lookup', {
    body: { artist: artistName, track: trackTitle },
  })
  if (error) throw error
  if (!data?.found) return { status: 'empty' }

  if (data.syncedLyrics) {
    const lines = parseLrc(data.syncedLyrics)
    if (lines.length) return { status: 'found', lines, synced: true }
  }
  if (data.plainLyrics) {
    const lines = data.plainLyrics
      .split('\n')
      .map((l: string) => l.trim())
      .filter((l: string) => l.length > 0)
    if (lines.length) return { status: 'found', lines, synced: false }
  }
  return { status: 'empty' }
}

/* ------------------------------------------------------------ review writes */

/**
 * Create or edit the signed-in user's review. The reviews table has a unique
 * constraint on (song_id, user_id) — verified against the live schema — so
 * this is always an upsert, never a duplicate insert.
 *
 * `edited` and `updated_at` are only touched on an edit; a first submission
 * leaves the column defaults alone so "edited" means what it says.
 */
export async function upsertReview(args: {
  songId: string
  userId: string
  rating: number
  title: string | null
  body: string | null
  isEdit: boolean
}): Promise<ReviewWithAuthor> {
  const row: Record<string, unknown> = {
    song_id: args.songId,
    user_id: args.userId,
    rating: args.rating,
    title: args.title?.trim() ? args.title.trim() : null,
    body: args.body?.trim() ? args.body.trim() : null,
  }
  if (args.isEdit) {
    row.edited = true
    row.updated_at = new Date().toISOString()
  }

  const { data, error } = await requireClient()
    .from('reviews')
    .upsert(row, { onConflict: 'song_id,user_id' })
    .select(REVIEW_SELECT)
    .single()
  if (error) throw error
  clearFeedCache()

  // A freshly written review can't already be liked by its author.
  return toReviewModel(data as unknown as ReviewRow, false)
}

export async function deleteReview(songId: string, userId: string) {
  // RLS scopes this to the author anyway; the filter keeps intent explicit.
  const { error } = await requireClient()
    .from('reviews')
    .delete()
    .eq('song_id', songId)
    .eq('user_id', userId)
  if (error) throw error
  clearFeedCache()
}


/* --------------------------------------------------------- likes & comments */

/**
 * A like is binary — insert to add, delete to remove. There's no update path
 * and no policy for one, which is why the table's primary key is the pair.
 */
export async function setReviewLike(
  reviewId: string,
  userId: string,
  liked: boolean
) {
  const client = requireClient()
  if (liked) {
    const { error } = await client
      .from('review_likes')
      .insert({ review_id: reviewId, user_id: userId })
    // Racing a double-tap hits the composite PK; already-liked is success.
    if (error && error.code !== '23505') throw error
  } else {
    const { error } = await client
      .from('review_likes')
      .delete()
      .eq('review_id', reviewId)
      .eq('user_id', userId)
    if (error) throw error
  }
}

/* ------------------------------------------------------------------ follows */

export async function getFollowedArtistIds(userId: string): Promise<Set<string>> {
  const { data, error } = await requireClient()
    .from('follows')
    .select('artist_id')
    .eq('user_id', userId)
  if (error) throw error
  return new Set((data ?? []).map((f) => f.artist_id))
}

export async function getFollowedArtists(
  userId: string
): Promise<ArtistCardModel[]> {
  const { data, error } = await requireClient()
    .from('follows')
    .select('artists(id, name, image_url, genres)')
    .eq('user_id', userId)
  if (error) throw error

  return (data ?? [])
    .map((row) => one((row as { artists: Rel<{
      id: string
      name: string
      image_url: string | null
      genres: string[] | null
    }> }).artists))
    .filter((a): a is NonNullable<typeof a> => Boolean(a))
    .map((a) => ({
      id: a.id,
      name: a.name,
      imageUrl: a.image_url,
      genres: a.genres ?? [],
    }))
}

/** Follow is binary, like a review like — insert to add, delete to remove. */
export async function setArtistFollow(
  userId: string,
  artistId: string,
  following: boolean
) {
  const client = requireClient()
  if (following) {
    const { error } = await client
      .from('follows')
      .insert({ user_id: userId, artist_id: artistId })
    // Racing a double-tap hits the unique constraint; already-followed is fine.
    if (error && error.code !== '23505') throw error
  } else {
    const { error } = await client
      .from('follows')
      .delete()
      .eq('user_id', userId)
      .eq('artist_id', artistId)
    if (error) throw error
  }
}

/* ----------------------------------------------------------------- profiles */

export async function getProfileDetail(
  userId: string
): Promise<ProfileDetail | null> {
  const client = requireClient()

  const { data, error } = await client
    .from('profiles')
    // `*` rather than a column list so this keeps working either side of
    // 0022, which adds is_private.
    .select('*')
    .eq('id', userId)
    .maybeSingle()
  if (error) {
    if (error.code === '22P02') return null // malformed uuid = bad link
    throw error
  }
  if (!data) return null

  // Every count goes through a security definer function. A private profile
  // still shows its numbers to someone who doesn't follow it — only the rows
  // behind them are hidden — and a direct count over reviews or follows
  // would read 0 for exactly those viewers. following_count() is followed
  // artists; follow_counts() is people.
  const [reviews, artists, people] = await Promise.all([
    client.rpc('review_count', { target: userId }),
    client.rpc('following_count', { target: userId }),
    client.rpc('follow_counts', { target: userId }),
  ])
  if (reviews.error && reviews.error.code !== 'PGRST202') throw reviews.error
  if (artists.error && artists.error.code !== 'PGRST202') throw artists.error
  if (people.error && people.error.code !== 'PGRST202') throw people.error
  const counts = people.error
    ? null
    : ((people.data as { followers: number; following: number }[] | null)?.[0] ?? null)

  return {
    id: data.id,
    username: data.username,
    displayName: data.display_name,
    bio: data.bio,
    avatarUrl: data.avatar_url,
    favoriteGenres: data.favorite_genres ?? [],
    reviewCount: reviews.error ? 0 : Number(reviews.data ?? 0),
    artistCount: artists.error ? 0 : Number(artists.data ?? 0),
    followerCount: Number(counts?.followers ?? 0),
    followingCount: Number(counts?.following ?? 0),
    isPrivate: Boolean((data as { is_private?: boolean }).is_private),
  }
}

type ReviewWithSongRow = {
  id: string
  rating: number
  title: string | null
  body: string | null
  created_at: string
  edited: boolean
  songs: Rel<{
    id: string
    title: string
    artists: Rel<{ name: string }>
    albums: Rel<{ cover_url: string | null }>
  }>
}

/** Every review this user has written, newest first, with song context. */
export async function getReviewsByUser(
  userId: string
): Promise<ReviewWithSong[]> {
  const { data, error } = await requireClient()
    .from('reviews')
    .select(
      'id, rating, title, body, created_at, edited, ' +
        'songs(id, title, artists(name), albums(cover_url))'
    )
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
  if (error) throw error

  return ((data ?? []) as unknown as ReviewWithSongRow[]).map((r) => {
    const song = one(r.songs)
    return {
      id: r.id,
      rating: r.rating,
      title: r.title,
      body: r.body,
      createdAt: r.created_at,
      edited: r.edited,
      song: song
        ? {
            id: song.id,
            title: song.title,
            artistName: one(song.artists)?.name ?? 'Unknown artist',
            coverUrl: one(song.albums)?.cover_url ?? null,
          }
        : null,
    }
  })
}

export async function updateProfile(
  userId: string,
  patch: {
    display_name?: string | null
    /** Lowercase; the database checks the rule on a change (0037). */
    username?: string
    bio?: string | null
    favorite_genres?: string[] | null
    avatar_url?: string | null
  }
) {
  const { error } = await requireClient()
    .from('profiles')
    .update(patch)
    .eq('id', userId)
  if (error) throw error
}

/**
 * Uploads to avatars/{userId}/… — storage policies key on that first path
 * segment, so the path is what enforces ownership, not the filename.
 */
export async function uploadAvatar(userId: string, file: File) {
  const client = requireClient()
  const ext = file.name.split('.').pop()?.toLowerCase() || 'png'
  const path = `${userId}/avatar-${Date.now()}.${ext}`

  const { error } = await client.storage
    .from('avatars')
    .upload(path, file, { upsert: true, contentType: file.type })
  if (error) throw error

  const { data } = client.storage.from('avatars').getPublicUrl(path)
  return data.publicUrl
}

/* --------------------------------------------------------------- song likes */

/**
 * Liking a song is separate from reviewing it — a user can do either, both,
 * or neither. Binary like the artist follow: insert to add, delete to remove.
 */
export async function setSongLike(
  userId: string,
  songId: string,
  liked: boolean
) {
  const client = requireClient()
  if (liked) {
    const { error } = await client
      .from('song_likes')
      .insert({ user_id: userId, song_id: songId })
    // Racing a double-tap hits the composite PK; already-liked is success.
    if (error && error.code !== '23505') throw error
  } else {
    const { error } = await client
      .from('song_likes')
      .delete()
      .eq('user_id', userId)
      .eq('song_id', songId)
    if (error) throw error
  }
}

export async function isSongLiked(userId: string, songId: string) {
  const { data, error } = await requireClient()
    .from('song_likes')
    .select('song_id')
    .eq('user_id', userId)
    .eq('song_id', songId)
    .maybeSingle()
  if (error) throw error
  return Boolean(data)
}

type LikedSongRow = {
  songs: Rel<{
    id: string
    title: string
    genre: string | null
    artist_id: string
    artists: Rel<{ name: string }>
    albums: Rel<{ cover_url: string | null }>
  }>
}

/** Songs this user liked, newest first. */
export async function getLikedSongs(userId: string): Promise<SongCardModel[]> {
  const { data, error } = await requireClient()
    .from('song_likes')
    .select(
      'created_at, songs(id, title, genre, artist_id, artists(name), albums(cover_url))'
    )
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
  if (error) throw error

  const rows = ((data ?? []) as unknown as LikedSongRow[])
    .map((r) => one(r.songs))
    .filter((s): s is NonNullable<typeof s> => Boolean(s)) as unknown as SongRow[]

  return decorate(rows)
}

/* ----------------------------------------------------------- people & follows */

const PERSON_SELECT = 'id, username, display_name, avatar_url'

function toPerson(r: {
  id: string
  username: string | null
  display_name: string | null
  avatar_url: string | null
}): PersonCardModel {
  return {
    id: r.id,
    username: r.username,
    displayName: r.display_name,
    avatarUrl: r.avatar_url,
  }
}

/** Matches username or display name. Never returns the viewer themselves. */
export async function searchPeople(
  query: string,
  viewerId?: string,
  limit = 20
): Promise<PersonCardModel[]> {
  const q = query.trim()
  if (!q) return []

  const { data, error } = await requireClient()
    .from('profiles')
    .select(PERSON_SELECT)
    .or(`username.ilike.%${q}%,display_name.ilike.%${q}%`)
    .limit(limit)
  if (error) throw error

  return (data ?? []).filter((r) => r.id !== viewerId).map(toPerson)
}

type FollowRow = { following_id: string; status: string }

/**
 * Follow state for a set of people, from the viewer's side only. Whether
 * they follow the viewer back doesn't change the button.
 */
export async function getFollowStates(
  viewerId: string,
  personIds: string[]
): Promise<Map<string, FollowState>> {
  const states = new Map<string, FollowState>()
  if (personIds.length === 0) return states

  const { data, error } = await requireClient()
    .from('user_follows')
    .select('following_id, status')
    .eq('follower_id', viewerId)
    .in('following_id', personIds)
  if (error) throw error

  for (const row of (data ?? []) as FollowRow[]) {
    states.set(row.following_id, row.status === 'accepted' ? 'following' : 'requested')
  }
  return states
}

/**
 * Follow someone. The database decides the outcome, not the client: a
 * trigger sets `accepted` for a public account and `pending` for a private
 * one, whatever the insert says.
 */
export async function followUser(viewerId: string, targetId: string): Promise<FollowState> {
  const client = requireClient()
  const { data, error } = await client
    .from('user_follows')
    .insert({ follower_id: viewerId, following_id: targetId })
    .select('status')
    .single()

  if (error) {
    // Already following or already requested (a double tap, or another tab):
    // report what's actually there rather than failing.
    if (error.code === '23505') {
      return (await getFollowStates(viewerId, [targetId])).get(targetId) ?? 'none'
    }
    throw error
  }
  return data.status === 'accepted' ? 'following' : 'requested'
}

/** Unfollow, or cancel a request that hasn't been answered yet. */
export async function unfollowUser(viewerId: string, targetId: string) {
  const { error } = await requireClient()
    .from('user_follows')
    .delete()
    .eq('follower_id', viewerId)
    .eq('following_id', targetId)
  if (error) throw error
}

/** Only the followed person may accept, enforced by RLS. */
export async function acceptFollowRequest(followerId: string, viewerId: string) {
  const { error } = await requireClient()
    .from('user_follows')
    .update({ status: 'accepted' })
    .eq('follower_id', followerId)
    .eq('following_id', viewerId)
  if (error) throw error
}

/** Decline a request, or remove someone who already follows you. */
export async function removeFollower(viewerId: string, followerId: string) {
  const { error } = await requireClient()
    .from('user_follows')
    .delete()
    .eq('follower_id', followerId)
    .eq('following_id', viewerId)
  if (error) throw error
}

type FollowRequestRow = {
  created_at: string
  follower: Rel<{
    id: string
    username: string | null
    display_name: string | null
    avatar_url: string | null
  }>
}

/** People waiting for the viewer to accept, newest first. */
export async function getFollowRequests(viewerId: string): Promise<FollowRequest[]> {
  const { data, error } = await requireClient()
    .from('user_follows')
    .select(`created_at, follower:profiles!user_follows_follower_id_fkey(${PERSON_SELECT})`)
    .eq('following_id', viewerId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
  if (error) throw error

  return ((data ?? []) as unknown as FollowRequestRow[]).flatMap((row) => {
    const person = one(row.follower)
    return person ? [{ person: toPerson(person), createdAt: row.created_at }] : []
  })
}

/**
 * How many requests are waiting, plus the first few people, for the "Make
 * your account public?" warning. Always a fresh read, never page state, so a
 * request that arrived after Settings opened is counted.
 */
export async function getPendingRequestSummary(
  viewerId: string,
  previewCount = 3
): Promise<{ count: number; people: PersonCardModel[] }> {
  const { data, error, count } = await requireClient()
    .from('user_follows')
    .select(`follower:profiles!user_follows_follower_id_fkey(${PERSON_SELECT})`, {
      count: 'exact',
    })
    .eq('following_id', viewerId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(previewCount)
  if (error) throw error

  const people = ((data ?? []) as unknown as Pick<FollowRequestRow, 'follower'>[])
    .map((row) => one(row.follower))
    .filter((p): p is NonNullable<typeof p> => Boolean(p))
    .map(toPerson)
  return { count: count ?? people.length, people }
}

/* ------------------------------------------------------------ unified search */

export type QuickResults = { songs: SongCardModel[]; artists: ArtistCardModel[]; people: PersonCardModel[] }

/**
 * The first few matches of each kind, for quick search. Only what's already
 * saved, never Spotify. One kind failing leaves the others; all failing throws.
 */
export async function quickSearch(query: string, viewerId?: string): Promise<QuickResults> {
  const [songs, artists, people] = await Promise.allSettled([
    localSongs(query, null).then((rows) => dedupeSongs(rows.map((r) => toCardModel(r))).slice(0, 5)),
    localArtists(query, null).then((found) => {
      const typed = query.toLowerCase()
      const starts = (a: ArtistCardModel) => Number(a.name.toLowerCase().startsWith(typed))
      return found.sort((a, b) => starts(b) - starts(a)).slice(0, 3)
    }),
    searchPeople(query, viewerId, 4),
  ])
  if (songs.status === 'rejected' && artists.status === 'rejected' && people.status === 'rejected') throw songs.reason
  return {
    songs: songs.status === 'fulfilled' ? songs.value : [],
    artists: artists.status === 'fulfilled' ? artists.value : [],
    people: people.status === 'fulfilled' ? people.value.slice(0, 3) : [],
  }
}

/**
 * One query, every result type. Sections run in parallel and a failing
 * section yields an empty list rather than taking the page down with it.
 *
 * Lyrics are deliberately excluded: that path costs one lyrics-lookup Edge
 * Function call per candidate song, which is far too slow to run on every
 * keystroke. Explore asks for it explicitly via searchCatalog(mode:'lyrics').
 */
export async function searchEverything(
  query: string,
  genre: string | null,
  viewerId?: string
): Promise<UnifiedResults> {
  const trimmed = query.trim()

  const [songsRes, artistsRes, peopleRes] = await Promise.allSettled([
    searchCatalog(trimmed, 'songs', genre),
    searchCatalog(trimmed, 'artists', genre),
    // People aren't part of the music catalog, so no genre filter applies.
    trimmed ? searchPeople(trimmed, viewerId) : Promise.resolve([]),
  ])

  if (songsRes.status === 'rejected')
    logError('catalog', 'song search failed', { error: songsRes.reason })
  if (artistsRes.status === 'rejected')
    logError('catalog', 'artist search failed', { error: artistsRes.reason })
  if (peopleRes.status === 'rejected')
    logError('catalog', 'people search failed', { error: peopleRes.reason })

  const songs =
    songsRes.status === 'fulfilled' && songsRes.value.mode === 'songs'
      ? dedupeSongs(songsRes.value.songs)
      : []
  const artists =
    artistsRes.status === 'fulfilled' && artistsRes.value.mode === 'artists'
      ? artistsRes.value.artists
      : []
  const people = peopleRes.status === 'fulfilled' ? peopleRes.value : []

  // Either catalog section may have hit the Spotify top-up; surface one note.
  const warning =
    (songsRes.status === 'fulfilled' ? songsRes.value.warning : undefined) ??
    (artistsRes.status === 'fulfilled' ? artistsRes.value.warning : undefined)

  return { songs, artists, people, warning }
}

/* ----------------------------------------------------------- notifications */

/**
 * Everything the bell needs, in one call.
 *
 * Pending follow requests come straight from user_follows rather than from
 * the stored follow_requested notification, so a request cancelled or
 * declined anywhere else disappears here with nothing to reconcile. Those
 * notifications are left out of the updates list for the same reason: the
 * request row at the top already shows them, and listing both would show
 * every request twice.
 */
export async function getNotificationCenter(
  viewerId: string
): Promise<NotificationCenter> {
  const client = requireClient()

  const [requests, notifs, announcements, reads, prefs, mutes] = await Promise.all([
    getFollowRequests(viewerId),
    client
      .from('notifications')
      .select('id, type, payload, read, created_at, group_key')
      .eq('user_id', viewerId)
      .neq('type', 'follow_requested')
      .order('created_at', { ascending: false })
      .limit(50),
    client
      .from('announcements')
      .select('id, title, body, link, created_at')
      .order('created_at', { ascending: false })
      .limit(20),
    client.from('announcement_reads').select('announcement_id').eq('user_id', viewerId),
    // Two switches also apply here, not only in notify(): pending follow
    // requests are read live from user_follows, and announcements are a
    // shared table with no per-user rows.
    getNotificationPrefs(viewerId),
    // Muting stops new notifications in the database (0046); ones that
    // arrived before the mute are left out here, page and bell alike.
    client.from('user_mutes').select('muted_id').eq('muter_id', viewerId),
  ])
  if (notifs.error) throw notifs.error
  const mutedIds = new Set(
    mutes.error ? [] : ((mutes.data ?? []) as { muted_id: string }[]).map((m) => m.muted_id)
  )
  if (announcements.error) throw announcements.error
  if (reads.error) throw reads.error

  const readIds = new Set((reads.data ?? []).map((r) => r.announcement_id))

  const notifications: NotificationRow[] = (notifs.data ?? [])
    .filter((n) => {
      const actor = (n.payload as Record<string, unknown> | null)?.actor_id
      return !(typeof actor === 'string' && mutedIds.has(actor))
    })
    .map((n) => ({
    id: n.id,
    type: n.type,
    payload: (n.payload ?? {}) as Record<string, unknown>,
    read: n.read,
    createdAt: n.created_at,
    groupKey: (n as { group_key?: string | null }).group_key ?? null,
  }))

  // Turned off, so they leave the page and the badge entirely.
  const anns: Announcement[] = (prefs.announcements ? (announcements.data ?? []) : []).map((a) => ({
    id: a.id,
    title: a.title,
    body: a.body,
    link: a.link,
    createdAt: a.created_at,
    read: readIds.has(a.id),
  }))

  const updates: UpdateItem[] = [
    ...notifications.map(
      (n): UpdateItem => ({ kind: 'notification', at: n.createdAt, notification: n })
    ),
    ...anns.map(
      (a): UpdateItem => ({ kind: 'announcement', at: a.createdAt, announcement: a })
    ),
  ].sort((x, y) => (x.at < y.at ? 1 : -1))

  const badge =
    // Turning requests off stops them counting, but they stay listed on the
    // Follow requests page: losing sight of a request someone sent you is
    // worse than a quiet badge.
    (prefs.follow_requests ? requests.length : 0) +
    // Several likes on one thing are one row on the page, so one here too.
    new Set(
      notifications
        .filter((n) => !n.read)
        .map(
          (n) =>
            n.groupKey ??
            (n.type === 'playlist_liked' && typeof n.payload.playlist_id === 'string'
              ? `playlist_liked:${n.payload.playlist_id}`
              : n.id)
        )
    ).size +
    anns.filter((a) => !a.read).length

  return { requests, updates, badge }
}

export async function markNotificationRead(id: string) {
  const { error } = await requireClient()
    .from('notifications')
    .update({ read: true })
    .eq('id', id)
  if (error) throw error
}

export async function markAnnouncementRead(announcementId: string, userId: string) {
  const { error } = await requireClient()
    .from('announcement_reads')
    .insert({ user_id: userId, announcement_id: announcementId })
  // Already marked is success, not an error.
  if (error && error.code !== '23505') throw error
}

export async function markAllRead(viewerId: string, updates: UpdateItem[]) {
  const client = requireClient()
  const unreadNotifs = updates
    .filter((u) => u.kind === 'notification' && !u.notification.read)
    .map((u) => (u as Extract<UpdateItem, { kind: 'notification' }>).notification.id)
  const unreadAnns = updates
    .filter((u) => u.kind === 'announcement' && !u.announcement.read)
    .map((u) => (u as Extract<UpdateItem, { kind: 'announcement' }>).announcement.id)

  await Promise.all([
    unreadNotifs.length
      ? client.from('notifications').update({ read: true }).in('id', unreadNotifs)
      : Promise.resolve(),
    unreadAnns.length
      ? client.from('announcement_reads').upsert(
          unreadAnns.map((id) => ({ user_id: viewerId, announcement_id: id })),
          { onConflict: 'user_id,announcement_id' }
        )
      : Promise.resolve(),
  ])
}

/** Display details for the people referenced by notification payloads. */
export async function getPeopleByIds(
  ids: string[]
): Promise<Map<string, PersonCardModel>> {
  const map = new Map<string, PersonCardModel>()
  if (ids.length === 0) return map

  const { data, error } = await requireClient()
    .from('profiles')
    .select(PERSON_SELECT)
    .in('id', ids)
  if (error) throw error

  for (const row of data ?? []) map.set(row.id, toPerson(row))
  return map
}

/**
 * Everything the notification renderers need to turn id-only payloads into
 * readable text: who acted, which song, and the opening words of a comment.
 * Three batched queries rather than one per notification.
 */
export type NotificationContext = {
  people: Map<string, PersonCardModel>
  /** Song id -> title and cover, for the sentence and the thumbnail. */
  songs: Map<string, { title: string; coverUrl: string | null }>
  /**
   * Comment id -> what the quote needs. Mentions are stored as <@id>; their
   * people are in `people`. likedByMe drives the Like button on the row.
   */
  comments: Map<string, { body: string; isReply: boolean; likedByMe: boolean }>
  artists: Map<string, { name: string; imageUrl: string | null }>
  albums: Map<string, { title: string; coverUrl: string | null }>
  /** Playlist id -> title and a cover (its own, or its first song's). */
  playlists: Map<string, { title: string; coverUrl: string | null }>
}

/**
 * Everything the notification rows show, looked up at render time so names,
 * titles and comment text are never stale.
 */
export async function getNotificationContext(
  notifications: NotificationRow[],
  viewerId?: string
): Promise<NotificationContext> {
  const client = requireClient()
  const str = (v: unknown) => (typeof v === 'string' ? v : null)

  const personIds = new Set<string>()
  const songIds = new Set<string>()
  const commentIds = new Set<string>()
  const artistIds = new Set<string>()
  const albumIds = new Set<string>()
  const playlistIds = new Set<string>()

  for (const n of notifications) {
    const playlist = str(n.payload.playlist_id)
    if (playlist) playlistIds.add(playlist)
    // On a release the actor is the artist, not a person, so it must not be
    // looked up in profiles — it would just miss.
    if (n.type === 'artist_release') {
      const artist = str(n.payload.actor_id) ?? str(n.payload.artist_id)
      if (artist) artistIds.add(artist)
      const album = str(n.payload.album_id)
      if (album) albumIds.add(album)
      continue
    }

    for (const key of ['actor_id', 'review_author_id']) {
      const v = str(n.payload[key])
      if (v) personIds.add(v)
    }
    const song = str(n.payload.song_id)
    if (song) songIds.add(song)
    const comment = str(n.payload.comment_id)
    if (comment) commentIds.add(comment)
  }

  const [songs, comments, liked, artists, albums, playlists] = await Promise.all([
    songIds.size
      ? client.from('songs').select('id, title, albums(cover_url)').in('id', [...songIds])
      : Promise.resolve({ data: [], error: null }),
    commentIds.size
      ? client.from('review_comments').select('id, body, parent_id').in('id', [...commentIds])
      : Promise.resolve({ data: [], error: null }),
    commentIds.size && viewerId
      ? client
          .from('comment_likes')
          .select('comment_id')
          .eq('user_id', viewerId)
          .in('comment_id', [...commentIds])
      : Promise.resolve({ data: [], error: null }),
    artistIds.size
      ? client.from('artists').select('id, name, image_url').in('id', [...artistIds])
      : Promise.resolve({ data: [], error: null }),
    albumIds.size
      ? client.from('albums').select('id, title, cover_url').in('id', [...albumIds])
      : Promise.resolve({ data: [], error: null }),
    playlistIds.size
      ? client
          .from('playlists')
          .select('id, title, cover_url, playlist_songs(position, songs(albums(cover_url)))')
          .in('id', [...playlistIds])
      : Promise.resolve({ data: [], error: null }),
  ])

  const playlistMap = new Map<string, { title: string; coverUrl: string | null }>()
  if (!playlists.error) {
    type P = {
      id: string
      title: string
      cover_url: string | null
      playlist_songs: { position: number; songs: Rel<{ albums: Rel<{ cover_url: string | null }> }> }[] | null
    }
    for (const pl of (playlists.data ?? []) as unknown as P[]) {
      const first = [...(pl.playlist_songs ?? [])]
        .sort((a, b) => a.position - b.position)
        .map((e) => one(one(e.songs)?.albums ?? null)?.cover_url ?? null)
        .find(Boolean)
      playlistMap.set(pl.id, { title: pl.title, coverUrl: pl.cover_url ?? first ?? null })
    }
  }

  const songMap = new Map<string, { title: string; coverUrl: string | null }>()
  if (!songs.error) {
    for (const s of (songs.data ?? []) as { id: string; title: string; albums: Rel<{ cover_url: string | null }> }[]) {
      songMap.set(s.id, { title: s.title, coverUrl: one(s.albums)?.cover_url ?? null })
    }
  }

  const likedIds = new Set(
    liked.error ? [] : ((liked.data ?? []) as { comment_id: string }[]).map((l) => l.comment_id)
  )
  const commentMap = new Map<string, { body: string; isReply: boolean; likedByMe: boolean }>()
  if (!comments.error) {
    for (const c of (comments.data ?? []) as { id: string; body: string; parent_id: string | null }[]) {
      commentMap.set(c.id, { body: c.body, isReply: c.parent_id !== null, likedByMe: likedIds.has(c.id) })
      // Mentioned people, so a quote can say @username.
      for (const m of c.body.matchAll(/<@([0-9a-f-]{36})>/g)) personIds.add(m[1])
    }
  }

  const people = personIds.size ? await getPeopleByIds([...personIds]) : new Map<string, PersonCardModel>()

  const artistMap = new Map<string, { name: string; imageUrl: string | null }>()
  if (!artists.error) {
    for (const a of (artists.data ?? []) as { id: string; name: string; image_url: string | null }[]) {
      artistMap.set(a.id, { name: a.name, imageUrl: a.image_url })
    }
  }

  const albumMap = new Map<string, { title: string; coverUrl: string | null }>()
  if (!albums.error) {
    for (const a of (albums.data ?? []) as { id: string; title: string; cover_url: string | null }[]) {
      albumMap.set(a.id, { title: a.title, coverUrl: a.cover_url })
    }
  }

  return {
    people,
    songs: songMap,
    comments: commentMap,
    artists: artistMap,
    albums: albumMap,
    playlists: playlistMap,
  }
}

/**
 * Unread counts for the notification filter chips, from the database
 * (several likes on one thing count once, as the page shows them).
 */
export async function getNotificationUnreadCounts(): Promise<Record<string, number>> {
  const { data, error } = await requireClient().rpc('notification_unread_counts')
  if (error) throw error
  return Object.fromEntries(
    ((data ?? []) as { category: string; unread: number }[]).map((r) => [r.category, r.unread])
  )
}

/* ------------------------------------------------------------ full lists */

type PersonRow = {
  id: string
  username: string | null
  display_name: string | null
  avatar_url: string | null
}

export type FollowListKind = 'followers' | 'following'

/**
 * Someone's accepted followers, or the people they follow, via security
 * definer functions — user_follows itself is readable only by the two people
 * in a row. Returns an empty list when the owner has hidden their lists or
 * the account is private and the viewer isn't an accepted follower; callers
 * read profiles.friends_list_visible to tell "hidden" from "none".
 */
export async function getFollowList(
  targetId: string,
  kind: FollowListKind,
  opts: { limit?: number; offset?: number } = {}
): Promise<PersonCardModel[]> {
  const { data, error } = await requireClient().rpc(
    kind === 'followers' ? 'get_followers' : 'get_following',
    { target: targetId }
  )
  if (error) throw error

  const rows = (data ?? []) as PersonRow[]

  // The function returns the whole list; page it here rather than adding
  // limit/offset arguments the UI would have to keep in step.
  const offset = opts.offset ?? 0
  const limit = opts.limit ?? rows.length
  return rows.slice(offset, offset + limit).map(toPerson)
}

export async function getFollowedArtistsPage(
  userId: string,
  opts: { limit?: number; offset?: number } = {}
): Promise<ArtistCardModel[]> {
  const limit = opts.limit ?? 30
  const offset = opts.offset ?? 0

  const { data, error } = await requireClient()
    .from('follows')
    .select('artists(id, name, image_url, genres)')
    .eq('user_id', userId)
    // Most recently followed first ("Listens to" names the newest), older
    // follows with no date after them; a fixed order, so pages don't
    // overlap and the same names show each time.
    .order('created_at', { ascending: false, nullsFirst: false })
    .order('artist_id', { ascending: true })
    .range(offset, offset + limit - 1)
  if (error) throw error

  return (data ?? [])
    .map((row) =>
      one(
        (row as {
          artists: Rel<{
            id: string
            name: string
            image_url: string | null
            genres: string[] | null
          }>
        }).artists
      )
    )
    .filter((a): a is NonNullable<typeof a> => Boolean(a))
    .map((a) => ({
      id: a.id,
      name: a.name,
      imageUrl: a.image_url,
      genres: a.genres ?? [],
    }))
}

export type ReviewSort = 'newest' | 'highest' | 'lowest'

export async function getReviewsByUserPage(
  userId: string,
  opts: { limit?: number; offset?: number; sort?: ReviewSort } = {}
): Promise<ReviewWithSong[]> {
  const limit = opts.limit ?? 30
  const offset = opts.offset ?? 0
  const sort = opts.sort ?? 'newest'

  let q = requireClient()
    .from('reviews')
    .select(
      'id, rating, title, body, created_at, edited, ' +
        'songs(id, title, artists(name), albums(cover_url))'
    )
    .eq('user_id', userId)

  if (sort === 'highest') q = q.order('rating', { ascending: false })
  else if (sort === 'lowest') q = q.order('rating', { ascending: true })
  // Newest is the tiebreak in every mode, so equal ratings stay stable.
  q = q.order('created_at', { ascending: false }).range(offset, offset + limit - 1)

  const { data, error } = await q
  if (error) throw error

  return ((data ?? []) as unknown as ReviewWithSongRow[]).map((r) => {
    const song = one(r.songs)
    return {
      id: r.id,
      rating: r.rating,
      title: r.title,
      body: r.body,
      createdAt: r.created_at,
      edited: r.edited,
      song: song
        ? {
            id: song.id,
            title: song.title,
            artistName: one(song.artists)?.name ?? 'Unknown artist',
            coverUrl: one(song.albums)?.cover_url ?? null,
          }
        : null,
    }
  })
}

/**
 * Whether this person's followers and following lists are public. The column
 * kept its original name, friends_list_visible. profiles is world-readable.
 */
export async function getFollowListsVisible(targetId: string) {
  const { data, error } = await requireClient()
    .from('profiles')
    .select('friends_list_visible')
    .eq('id', targetId)
    .maybeSingle()
  if (error) throw error
  return data?.friends_list_visible ?? true
}
