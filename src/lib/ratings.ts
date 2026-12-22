import { supabase } from './supabase'

/**
 * One song's ratings: yours, and how everyone's spread over the stars.
 * Both read the reviews table, so RLS decides whose ratings count: a private
 * account's rating is in the song's average but not in the spread.
 */

function client() {
  if (!supabase) throw new Error('Supabase is not configured')
  return supabase
}

/** Ratings per star: [1★, 2★, 3★, 4★, 5★]. */
export type Spread = [number, number, number, number, number]

/** Fewer ratings than this say nothing about how people feel. */
export const SPREAD_MIN = 3

export type MyRating = { rating: number; written: boolean }

export async function getMyRating(songId: string, userId: string): Promise<MyRating | null> {
  const { data, error } = await client()
    .from('reviews')
    .select('rating, title, body')
    .eq('song_id', songId)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  if (!data) return null
  return { rating: data.rating as number, written: Boolean(data.title?.trim() || data.body?.trim()) }
}

export async function getSpread(songId: string): Promise<Spread> {
  const { data, error } = await client().from('reviews').select('rating').eq('song_id', songId).limit(1000)
  if (error) throw error
  const spread: Spread = [0, 0, 0, 0, 0]
  for (const { rating } of (data ?? []) as { rating: number }[]) {
    if (rating >= 1 && rating <= 5) spread[Math.round(rating) - 1] += 1
  }
  return spread
}

export const spreadTotal = (s: Spread) => s.reduce((n, v) => n + v, 0)

/** What the spread says in a few words, or null when it says nothing clear. */
export function consensus(s: Spread): string | null {
  const total = spreadTotal(s)
  if (total < SPREAD_MIN) return null
  const high = (s[3] + s[4]) / total
  const low = (s[0] + s[1]) / total
  if (high >= 0.3 && low >= 0.3) return 'People are split on this one'
  if (high >= 0.75) return 'Most people love it'
  if (low >= 0.5) return "Most people aren't sold on it"
  return null
}
