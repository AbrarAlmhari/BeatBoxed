import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { getPreview, type PreviewResult } from './preview'
import { recordPlay } from './catalog'
import { useAuth } from './auth'
import type { SongCardModel } from './types'
import { MIN_PLAY_SECONDS, SKIP_NOTICE_MS } from './config'
import { logWarn } from './log'

export type PlayerTrack = SongCardModel & {
  itunesTrackId?: number | null
  itunesCheckedAt?: string | null
  spotifyId?: string | null
}

type PlayerState = {
  current: PlayerTrack | null
  queue: PlayerTrack[]
  index: number
  isPlaying: boolean
  /** True while the preview URL is being resolved. */
  loading: boolean
  /** No iTunes match — offer Spotify instead of a dead play button. */
  unavailable: boolean
  /**
   * Why the player is about to move on by itself, shown where the mini
   * player normally puts the artist name. Null when nothing to say.
   */
  skipNotice: string | null
  position: number
  duration: number
}

type PlayerApi = PlayerState & {
  /**
   * Bumped whenever a play is recorded. Explore watches it so Recently
   * Viewed refreshes without a reload.
   */
  historyVersion: number
  /** Queues the whole list from the tapped song, so next/previous work. */
  playQueue: (tracks: PlayerTrack[], startIndex: number) => void
  toggle: (track?: PlayerTrack) => void
  next: () => void
  previous: () => void
  seek: (seconds: number) => void
  /** 0 to 1, remembered on this device. */
  volume: number
  setVolume: (volume: number) => void
  stop: () => void
}

const VOLUME_KEY = 'beatboxed:volume'
function savedVolume() {
  try {
    const raw = localStorage.getItem(VOLUME_KEY)
    const v = raw === null ? 1 : Number(raw)
    return v >= 0 && v <= 1 ? v : 1
  } catch {
    return 1
  }
}

const PlayerContext = createContext<PlayerApi | null>(null)

/**
 * Every player's audio element, kept after its provider unmounts: leaving
 * the shell (for the About page) doesn't stop the music, so pages outside
 * it can still pause it before playing their own.
 */
const playerAudio = new Set<HTMLAudioElement>()

/** Pauses the app's music player, wherever it is. */
export function pauseAppPlayer() {
  for (const audio of playerAudio) if (!audio.paused) audio.pause()
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  // One element for the whole app, so audio survives navigation.
  const audioRef = useRef<HTMLAudioElement | null>(null)
  if (!audioRef.current && typeof Audio !== 'undefined') {
    audioRef.current = new Audio()
    audioRef.current.preload = 'none'
  }

  const [state, setState] = useState<PlayerState>({
    current: null,
    queue: [],
    index: -1,
    isPlaying: false,
    loading: false,
    unavailable: false,
    skipNotice: null,
    position: 0,
    duration: 0,
  })

  const [volume, setVolumeState] = useState(savedVolume)
  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume
  }, [volume])
  const setVolume = useCallback((next: number) => {
    const v = Math.min(1, Math.max(0, next))
    setVolumeState(v)
    try {
      localStorage.setItem(VOLUME_KEY, String(v))
    } catch {
      // Storage is off (private browsing): it still applies this visit.
    }
  }, [])

  // Guards against a slow lookup for a track the user already moved past.
  const loadToken = useRef(0)

  const [historyVersion, setHistoryVersion] = useState(0)
  /** Real seconds of audio heard for the current track, seeks excluded. */
  const listened = useRef(0)
  /** Previous currentTime, to turn timeupdate into a delta. */
  const lastTime = useRef(0)
  /** Song id already written to play_history for this load. */
  const recorded = useRef<string | null>(null)
  /** Handlers fire outside render; they need these without a redraw. */
  const currentTrack = useRef<PlayerTrack | null>(null)
  /**
   * play_history writes, chained so they land in the order they were made:
   * two quick plays in a row must leave the later one newest.
   */
  const writes = useRef<Promise<unknown>>(Promise.resolve())
  const enqueueWrite = useCallback((write: () => Promise<unknown>) => {
    // A failed write must not wedge the chain for every write after it.
    writes.current = writes.current.then(write).catch((err: unknown) => {
      logWarn('player', 'play history write failed', { error: err })
    })
  }, [])
  /**
   * Songs known to have no preview, for this session. iTunes is rate
   * limited and the answer doesn't change mid-session, so a queue full of
   * unplayable songs costs one lookup each rather than one per attempt.
   */
  const noPreview = useRef(new Set<string>())
  /** One song looked up ahead of time, so the next track starts instantly. */
  const prefetched = useRef(new Map<string, PreviewResult>())
  /** The pending auto-skip, so Next can pre-empt it. */
  const skipTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Queue and position, readable from async code without a stale closure. */
  const queueRef = useRef<PlayerTrack[]>([])
  const indexRef = useRef(-1)
  /** load() needs to start the next track, which is defined after it. */
  const playAtRef = useRef<(index: number, direction: 1 | -1) => void>(() => {})

  const cancelSkip = useCallback(() => {
    if (skipTimer.current) clearTimeout(skipTimer.current)
    skipTimer.current = null
  }, [])

  /** Preview lookup with the session cache and the one-ahead prefetch in front. */
  const resolvePreview = useCallback(
    async (track: PlayerTrack): Promise<PreviewResult> => {
      if (noPreview.current.has(track.id)) return { status: 'unavailable' }
      const ready = prefetched.current.get(track.id)
      if (ready) {
        prefetched.current.delete(track.id)
        return ready
      }
      const result = await getPreview({
        id: track.id,
        title: track.title,
        artistName: track.artistName,
        itunesTrackId: track.itunesTrackId,
        itunesCheckedAt: track.itunesCheckedAt,
      })
      if (result.status !== 'ok') noPreview.current.add(track.id)
      return result
    },
    []
  )

  const userId = useRef<string | null>(null)
  useEffect(() => {
    userId.current = user?.id ?? null
  }, [user])
  useEffect(() => {
    currentTrack.current = state.current
  }, [state.current])

  const load = useCallback(async (
    track: PlayerTrack,
    autoplay: boolean,
    /** Which way to keep going if this song turns out to be unplayable. */
    direction: 1 | -1 = 1
  ) => {
    const audio = audioRef.current
    if (!audio) return
    cancelSkip()

    // Every play starts from the beginning; there is no resume point.
    listened.current = 0
    lastTime.current = 0
    recorded.current = null

    const token = ++loadToken.current

    setState((s) => ({
      ...s,
      current: track,
      loading: true,
      unavailable: false,
      skipNotice: null,
      position: 0,
      duration: 0,
    }))

    const result = await resolvePreview(track)
    if (token !== loadToken.current) return

    if (result.status !== 'ok') {
      audio.pause()

      // A song played on its own isn't a queue to move through: there's
      // nowhere to skip to, so it keeps the existing dead-end treatment with
      // the Open in Spotify fallback.
      const queue = queueRef.current
      if (queue.length <= 1) {
        setState((s) => ({
          ...s,
          loading: false,
          unavailable: true,
          isPlaying: false,
          skipNotice: null,
        }))
        return
      }

      const nextIndex = indexRef.current + direction
      if (!queue[nextIndex]) {
        // Walked off the end with nothing playable. Stop and say so rather
        // than leaving a silent player that looks broken.
        setState((s) => ({
          ...s,
          loading: false,
          unavailable: true,
          isPlaying: false,
          skipNotice: 'No previews available for the rest of this list.',
        }))
        return
      }

      setState((s) => ({
        ...s,
        loading: false,
        unavailable: true,
        isPlaying: false,
        skipNotice: `No preview for ${track.title} — skipping`,
      }))
      skipTimer.current = setTimeout(() => {
        skipTimer.current = null
        playAtRef.current(nextIndex, direction)
      }, SKIP_NOTICE_MS)
      return
    }

    audio.src = result.url
    setState((s) => ({ ...s, loading: false, unavailable: false, skipNotice: null }))
    if (autoplay) {
      try {
        await audio.play()
      } catch (err) {
        // Autoplay policies can refuse playback not tied to a gesture.
        logWarn('player', 'playback blocked', { error: err })
        setState((s) => ({ ...s, isPlaying: false }))
      }
    }
  }, [cancelSkip, resolvePreview])

  /** Moves to a queue position and starts it, remembering which way we're going. */
  const playAt = useCallback(
    (index: number, direction: 1 | -1) => {
      const track = queueRef.current[index]
      if (!track) return
      indexRef.current = index
      setState((s) => ({ ...s, index }))
      void load(track, true, direction)
    },
    [load]
  )
  useEffect(() => {
    playAtRef.current = playAt
  }, [playAt])

  const playQueue = useCallback(
    (tracks: PlayerTrack[], startIndex: number) => {
      const track = tracks[startIndex]
      if (!track) return
      queueRef.current = tracks
      indexRef.current = startIndex
      setState((s) => ({ ...s, queue: tracks, index: startIndex }))
      void load(track, true)
    },
    [load]
  )

  const toggle = useCallback(
    (track?: PlayerTrack) => {
      const audio = audioRef.current
      if (!audio) return

      // Tapping a different song replaces what's playing.
      if (track && track.id !== state.current?.id) {
        queueRef.current = [track]
        indexRef.current = 0
        setState((s) => ({ ...s, queue: [track], index: 0 }))
        void load(track, true)
        return
      }
      if (!state.current) return

      if (audio.paused) void audio.play().catch(() => {})
      else audio.pause()
    },
    [load, state.current]
  )

  // Reads the refs, not state, so it still works while a load is in flight
  // or an auto-skip is counting down — and pre-empts that countdown.
  const next = useCallback(() => {
    cancelSkip()
    playAt(indexRef.current + 1, 1)
  }, [cancelSkip, playAt])

  const previous = useCallback(() => {
    const audio = audioRef.current
    const skipping = skipTimer.current !== null
    // Restart first, like every other player, before stepping back — but not
    // while the current song is failing, where restarting means nothing.
    if (!skipping && audio && audio.currentTime > 3) {
      audio.currentTime = 0
      return
    }
    cancelSkip()
    const at = indexRef.current - 1
    if (!queueRef.current[at]) {
      if (audio) audio.currentTime = 0
      return
    }
    playAt(at, -1)
  }, [cancelSkip, playAt])

  const seek = useCallback((seconds: number) => {
    const audio = audioRef.current
    if (audio) audio.currentTime = seconds
  }, [])

  const stop = useCallback(() => {
    const audio = audioRef.current
    cancelSkip()
    if (audio) {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
    loadToken.current++
    setState({
      current: null,
      queue: [],
      index: -1,
      isPlaying: false,
      loading: false,
      unavailable: false,
      skipNotice: null,
      position: 0,
      duration: 0,
    })
    queueRef.current = []
    indexRef.current = -1
    recorded.current = null
  }, [cancelSkip])

  /**
   * Look one song ahead while the current one plays, so a skip is instant and
   * an unplayable next track is usually known before the user gets there.
   * One ahead only — iTunes is rate limited and a whole queue of lookups on
   * every track change would be rude.
   */
  useEffect(() => {
    const upcoming = state.queue[state.index + 1]
    if (!upcoming) return
    if (noPreview.current.has(upcoming.id)) return
    if (prefetched.current.has(upcoming.id)) return

    let cancelled = false
    void getPreview({
      id: upcoming.id,
      title: upcoming.title,
      artistName: upcoming.artistName,
      itunesTrackId: upcoming.itunesTrackId,
      itunesCheckedAt: upcoming.itunesCheckedAt,
    })
      .then((result) => {
        if (cancelled) return
        if (result.status === 'ok') prefetched.current.set(upcoming.id, result)
        else noPreview.current.add(upcoming.id)
      })
      .catch((err: unknown) => {
        logWarn('player', 'preview prefetch failed', { error: err })
      })
    return () => {
      cancelled = true
    }
  }, [state.queue, state.index])

  // Clearing the countdown on unmount keeps a torn-down provider from
  // starting a track nobody is listening to.
  useEffect(() => cancelSkip, [cancelSkip])

  // A silent element is no longer worth pausing; one still playing stays
  // listed so the About page can pause it.
  useEffect(() => {
    const audio = audioRef.current
    if (audio) playerAudio.add(audio)
    return () => {
      if (audio?.paused) playerAudio.delete(audio)
    }
  }, [])

  // Audio element -> state
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return

    const onPlay = () => setState((s) => ({ ...s, isPlaying: true }))

    const onPause = () => setState((s) => ({ ...s, isPlaying: false }))

    const onTime = () => {
      const now = audio.currentTime
      const delta = now - lastTime.current
      lastTime.current = now
      // Only forward movement at roughly real-time counts; this filters out
      // seeks and the reset to zero on a new source, so dragging the
      // scrubber can't fake a play.
      if (delta > 0 && delta < 1.5) listened.current += delta

      setState((s) => ({ ...s, position: now }))

      const uid = userId.current
      const track = currentTrack.current
      if (
        uid &&
        track &&
        recorded.current !== track.id &&
        listened.current >= MIN_PLAY_SECONDS
      ) {
        recorded.current = track.id
        // Tells Explore its rail is stale, but only once the row exists, or
        // the refetch could beat the write and miss it.
        enqueueWrite(async () => {
          await recordPlay(uid, track.id)
          setHistoryVersion((v) => v + 1)
        })
      }
    }

    const onMeta = () => {
      const duration = Number.isFinite(audio.duration) ? audio.duration : 0
      setState((s) => ({ ...s, duration }))
    }

    const onEnded = () => setState((s) => ({ ...s, isPlaying: false, position: 0 }))

    audio.addEventListener('play', onPlay)
    audio.addEventListener('pause', onPause)
    audio.addEventListener('timeupdate', onTime)
    audio.addEventListener('loadedmetadata', onMeta)
    audio.addEventListener('ended', onEnded)
    return () => {
      audio.removeEventListener('play', onPlay)
      audio.removeEventListener('pause', onPause)
      audio.removeEventListener('timeupdate', onTime)
      audio.removeEventListener('loadedmetadata', onMeta)
      audio.removeEventListener('ended', onEnded)
    }
  }, [enqueueWrite])

  // A finished preview rolls on to the next queued track.
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    const onEnded = () => next()
    audio.addEventListener('ended', onEnded)
    return () => audio.removeEventListener('ended', onEnded)
  }, [next])

  // Lock screens and keyboard media keys.
  useEffect(() => {
    if (!('mediaSession' in navigator) || !state.current) return
    const t = state.current
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title,
      artist: t.artistName,
      album: 'Beatboxed — 30s preview',
      artwork: t.coverUrl ? [{ src: t.coverUrl, sizes: '512x512', type: 'image/jpeg' }] : [],
    })
    // Play only plays and pause only pauses: a pause sent while already
    // paused must not start the music.
    navigator.mediaSession.setActionHandler('play', () => {
      const audio = audioRef.current
      if (audio?.paused) void audio.play().catch(() => {})
    })
    navigator.mediaSession.setActionHandler('pause', () => {
      const audio = audioRef.current
      if (audio && !audio.paused) audio.pause()
    })
    navigator.mediaSession.setActionHandler('nexttrack', () => next())
    navigator.mediaSession.setActionHandler('previoustrack', () => previous())
  }, [state.current, next, previous])

  // Logging out must not leave someone else's music playing.
  useEffect(() => {
    if (user) return
    stop()
  }, [user, stop])

  const value = useMemo<PlayerApi>(
    () => ({ ...state, historyVersion, volume, setVolume, playQueue, toggle, next, previous, seek, stop }),
    [state, historyVersion, volume, setVolume, playQueue, toggle, next, previous, seek, stop]
  )

  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>
}

export function usePlayer() {
  const ctx = useContext(PlayerContext)
  if (!ctx) throw new Error('usePlayer must be used inside <PlayerProvider>')
  return ctx
}
