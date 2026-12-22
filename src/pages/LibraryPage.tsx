import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useWideLayout } from '@/lib/conversations'
import { useSearchParams } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageGlow } from '@/components/ui/PageGlow'
import { SkeletonMediaGrid } from '@/components/ui/Skeleton'
import { TabPanel, Tabs } from '@/components/ui/Tabs'
import { PlaylistGrid, PlaylistGridSkeleton } from '@/components/playlist/PlaylistGrid'
import { PlaylistForm } from '@/components/playlist/PlaylistForm'
import { SavedPlaylists } from '@/components/playlist/SavedPlaylists'
import {
  createPlaylist,
  getUserPlaylists,
  uploadPlaylistCover,
  type PlaylistSummary,
} from '@/lib/playlists'
import { MediaCard } from '@/components/ui/MediaCard'
import { FollowedArtistsGrid } from '@/components/profile/FollowedArtistsGrid'
import { useAuth } from '@/lib/auth'
import { usePlayer } from '@/lib/player'
import { getFollowedArtists, getLikedSongs } from '@/lib/catalog'
import type { ArtistCardModel, SongCardModel } from '@/lib/types'
import { logError } from '@/lib/log'

type Tab = 'playlists' | 'saved' | 'liked' | 'artists'

// "Mine" is your own playlists; "Saved" other people's you saved (links,
// not copies). Artists stays as the last tab.
const TABS: { id: Tab; label: string }[] = [
  { id: 'playlists', label: 'Mine' },
  { id: 'saved', label: 'Saved' },
  { id: 'liked', label: 'Liked songs' },
  { id: 'artists', label: 'Artists' },
]

const isTab = (v: string | null): v is Tab => TABS.some((t) => t.id === v)

/** Always the signed-in user's own library — there's no view of someone else's. */
export default function LibraryPage() {
  const { user } = useAuth()
  const player = usePlayer()
  // ?tab=saved opens Saved (the "Saved to your Library" toast's View).
  const [params, setParams] = useSearchParams()
  const fromUrl = params.get('tab')
  const [tab, setTabState] = useState<Tab>(isTab(fromUrl) ? fromUrl : 'playlists')
  const setTab = (next: Tab) => {
    setTabState(next)
    setParams(next === 'playlists' ? {} : { tab: next }, { replace: true })
  }
  useEffect(() => {
    if (isTab(fromUrl)) setTabState(fromUrl)
  }, [fromUrl])

  const [liked, setLiked] = useState<SongCardModel[] | null>(null)
  const [artists, setArtists] = useState<ArtistCardModel[] | null>(null)
  const [playlists, setPlaylists] = useState<PlaylistSummary[] | null>(null)
  const [creating, setCreating] = useState(false)
  const wide = useWideLayout()
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useEffect(() => setSlot(document.getElementById('topbar-actions')), [])

  // The bottom bar's Create → New playlist lands here with ?new=1: Mine,
  // with the new-playlist form open.
  useEffect(() => {
    if (params.get('new') !== '1') return
    setTabState('playlists')
    setCreating(true)
    setParams({}, { replace: true })
  }, [params, setParams])

  useEffect(() => {
    if (tab !== 'liked' || !user || liked) return
    getLikedSongs(user.id)
      .then(setLiked)
      .catch((err) => {
        logError('library', 'liked songs failed', { error: err })
        setLiked([])
      })
  }, [tab, user, liked])

  useEffect(() => {
    if (tab !== 'playlists' || !user || playlists) return
    getUserPlaylists(user.id)
      .then(setPlaylists)
      .catch((err) => {
        logError('library', 'playlists failed', { error: err })
        setPlaylists([])
      })
  }, [tab, user, playlists])

  useEffect(() => {
    if (tab !== 'artists' || !user || artists) return
    getFollowedArtists(user.id)
      .then(setArtists)
      .catch((err) => {
        logError('library', 'followed artists failed', { error: err })
        setArtists([])
      })
  }, [tab, user, artists])

  return (
    <div className="relative isolate flex flex-col gap-6 pt-2">
      <PageGlow strength="soft" />
      <h1 className="text-page-title max-md:sr-only">Library</h1>

      <Tabs tabs={TABS} value={tab} onChange={setTab} label="Library" idPrefix="library" sticky />

      <TabPanel idPrefix="library" value={tab}>

      {tab === 'liked' && (
        <section>
          {liked === null ? (
            <SkeletonMediaGrid count={10} />
          ) : liked.length === 0 ? (
            <EmptyState
              face="happy-sticker"
              title="No liked songs yet"
              detail="Open a song and tap Like to keep it here."
            />
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
              {liked.map((song, i) => (
                <MediaCard
                  key={song.id}
                  to={`/song/${song.id}`}
                  onPlay={() =>
                    player.current?.id === song.id
                      ? player.toggle()
                      : player.playQueue(liked, i)
                  }
                  isCurrent={player.current?.id === song.id}
                  isPlaying={player.current?.id === song.id && player.isPlaying}
                  isLoading={player.current?.id === song.id && player.loading}
                  title={song.title}
                  subtitle={song.artistName}
                  coverUrl={song.coverUrl}
                  ratingAvg={song.ratingAvg}
                  reviewCount={song.reviewCount}
                  tint={liked.length > 1 ? i / (liked.length - 1) : 0.5}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {tab === 'playlists' && (
        <section className="flex flex-col gap-5">
          {creating ? (
            <Card className="sm:max-w-md">
              <PlaylistForm
                submitLabel="Create playlist"
                onCancel={() => setCreating(false)}
                onSubmit={async ({ title, description, coverFile }) => {
                  if (!user) return
                  const made = await createPlaylist(user.id, title, description)
                  // The upload needs an id, so it can only happen now.
                  if (coverFile) {
                    made.coverUrl = await uploadPlaylistCover(
                      user.id,
                      made.id,
                      coverFile
                    )
                  }
                  setPlaylists((prev) => [made, ...(prev ?? [])])
                  setCreating(false)
                }}
              />
            </Card>
          ) : !wide ? (
            // Phone: a round "+" beside the title once there are playlists;
            // an empty list keeps the big button in its card below.
            slot &&
            playlists !== null &&
            playlists.length > 0 &&
            createPortal(
              <button
                type="button"
                onClick={() => setCreating(true)}
                aria-label="New playlist"
                className="tap-44 round-btn bg-primary/20 text-[#e4dbff] transition-colors duration-200 ease-soft hover:bg-primary/30 active:scale-95"
              >
                <Plus className="size-5" strokeWidth={2.25} aria-hidden />
              </button>,
              slot
            )
          ) : (
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="flex min-h-11 w-fit items-center gap-2 rounded-button bg-primary-solid px-4 text-button text-white transition-all duration-200 ease-soft hover:bg-primary-deep active:scale-[0.97]"
            >
              <Plus className="size-4" strokeWidth={2} aria-hidden />
              New playlist
            </button>
          )}

          {playlists === null ? (
            <PlaylistGridSkeleton />
          ) : playlists.length === 0 ? (
            <EmptyState
              face="happy-sticker"
              title="No playlists yet"
              detail={wide ? 'Make one above, then add songs from any song page.' : 'Make one, then add songs from any song page.'}
              action={
                !wide && !creating ? (
                  <button type="button" onClick={() => setCreating(true)} className="btn-primary px-4 text-[14.5px]">
                    <Plus className="size-4" strokeWidth={2} aria-hidden />
                    New playlist
                  </button>
                ) : undefined
              }
            />
          ) : (
            <PlaylistGrid playlists={playlists} />
          )}
        </section>
      )}

      {tab === 'saved' && (
        <section>
          <SavedPlaylists />
        </section>
      )}

      {tab === 'artists' && (
        <section>
          {artists === null ? (
            <SkeletonMediaGrid count={4} />
          ) : artists.length === 0 ? (
            <EmptyState
              face="sleepy-sticker"
              title="No artists followed"
              detail="Follow an artist from a song page or from search."
            />
          ) : (
            <FollowedArtistsGrid
              artists={artists}
              showUnfollow
              onUnfollowed={(artistId) =>
                setArtists((prev) => (prev ?? []).filter((a) => a.id !== artistId))
              }
            />
          )}
        </section>
      )}
      </TabPanel>
    </div>
  )
}
