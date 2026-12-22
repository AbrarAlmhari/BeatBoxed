import { Suspense, useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import { AuthProvider, useAuth } from '@/lib/auth'
import { arrival } from '@/lib/authLinks'
import { RequireAuth } from '@/components/auth/RequireAuth'
import { AppShell } from '@/components/layout/AppShell'
import Login from '@/pages/Login'
import Home from '@/pages/Home'
import { OnboardingRoot, RequireSetup } from '@/lib/onboardingContext'
import { lazyPage, preloadPages } from '@/lib/lazyPage'
import { useRouteTitle } from '@/lib/pageTitle'
import { ErrorBoundary } from '@/components/ui/ErrorBoundary'

// Home and Log in come with the app; every other page is its own download,
// fetched ahead once the first page has settled.
const SignUp = lazyPage(() => import('@/pages/SignUp'))
const ForgotPassword = lazyPage(() => import('@/pages/ForgotPassword'))
const ResetPassword = lazyPage(() => import('@/pages/ResetPassword'))
const Explore = lazyPage(() => import('@/pages/Explore'))
const RailList = lazyPage(() => import('@/pages/RailList'))
const Welcome = lazyPage(() => import('@/pages/Welcome'))
const LibraryPage = lazyPage(() => import('@/pages/LibraryPage'))
const Profile = lazyPage(() => import('@/pages/Profile'))
const Song = lazyPage(() => import('@/pages/Song'))
const Playlist = lazyPage(() => import('@/pages/Playlist'))
const Artist = lazyPage(() => import('@/pages/Artist'))
const Album = lazyPage(() => import('@/pages/Album'))
const SettingsPage = lazyPage(() => import('@/pages/Settings'))
const MutedAccounts = lazyPage(() => import('@/pages/MutedAccounts'))
const WeeklySong = lazyPage(() => import('@/pages/WeeklySong'))
const Recap = lazyPage(() => import('@/pages/Recap'))
const Notifications = lazyPage(() => import('@/pages/Notifications'))
const FollowRequests = lazyPage(() => import('@/pages/FollowRequests'))
const ProfileFollows = lazyPage(() => import('@/pages/ProfileFollows'))
const ProfileArtists = lazyPage(() => import('@/pages/ProfileArtists'))
const ProfilePlaylists = lazyPage(() => import('@/pages/ProfilePlaylists'))
const ProfileReviews = lazyPage(() => import('@/pages/ProfileReviews'))
const NowPlaying = lazyPage(() => import('@/pages/NowPlaying'))
const NotFound = lazyPage(() => import('@/pages/NotFound'))
const About = lazyPage(() => import('@/pages/About'))

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <RecoveryToResetPage />
        <PageChores />
        <ErrorBoundary>
        <Suspense fallback={<div className="min-h-dvh bg-background" />}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<SignUp />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          {/* Public, signed in or not. */}
          <Route path="/about" element={<About />} />

          <Route element={<RequireAuth />}>
            {/* Setup and tour state for the signed-in user, read once. */}
            <Route element={<OnboardingRoot />}>
            {/* First-time setup: outside the shell, so no navigation. */}
            <Route path="/welcome" element={<Welcome />} />
            {/* Anyone who hasn't finished setup goes to /welcome first. */}
            <Route element={<RequireSetup />}>
            {/* Inside RequireAuth so logging out tears the player down with it. */}
            <Route element={<AppShell />}>
              <Route index element={<Home />} />
              <Route path="explore" element={<Explore />} />
              <Route path="explore/:rail" element={<RailList />} />
              <Route path="library" element={<LibraryPage />} />
              <Route path="profile" element={<Profile />} />
              <Route path="profile/:userId" element={<Profile />} />
              <Route
                path="profile/:userId/followers"
                element={<ProfileFollows key="followers" kind="followers" />}
              />
              <Route
                path="profile/:userId/following"
                element={<ProfileFollows key="following" kind="following" />}
              />
              {/* Old links (bookmarks, notifications) still land somewhere. */}
              <Route path="profile/:userId/friends" element={<FriendsRedirect />} />
              <Route path="profile/:userId/artists" element={<ProfileArtists />} />
              <Route path="profile/:userId/playlists" element={<ProfilePlaylists />} />
              <Route path="profile/:userId/reviews" element={<ProfileReviews />} />
              <Route path="song/:id" element={<Song />} />
              <Route path="playlist/:id" element={<Playlist />} />
              <Route path="artist/:id" element={<Artist />} />
              <Route path="album/:id" element={<Album />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="settings/muted" element={<MutedAccounts />} />
              <Route path="week" element={<WeeklySong />} />
              <Route path="recap" element={<Recap />} />
              <Route path="notifications" element={<Notifications />} />
              <Route path="notifications/requests" element={<FollowRequests />} />
              <Route path="now-playing" element={<NowPlaying />} />
              <Route path="*" element={<NotFound />} />
            </Route>
            </Route>
            </Route>
          </Route>
        </Routes>
        </Suspense>
        </ErrorBoundary>
      </AuthProvider>
    </BrowserRouter>
  )
}

/** The tab's title for each address, and the other pages fetched ahead. */
function PageChores() {
  useRouteTitle(useLocation().pathname)
  useEffect(preloadPages, [])
  return null
}

/** The friends list became the followers list. */
function FriendsRedirect() {
  const { userId } = useParams()
  return <Navigate to={`/profile/${userId}/followers`} replace />
}

/**
 * A reset link that Supabase sent somewhere other than /reset-password
 * (it falls back to the Site URL when /reset-password isn't in its Redirect
 * URLs list): take it to the reset page, once, wherever it landed.
 */
let recoveryHandled = false
function RecoveryToResetPage() {
  const navigate = useNavigate()
  const { loading } = useAuth()
  useEffect(() => {
    // Only once Supabase has read the link from the address, which moving
    // to another page would wipe.
    if (loading || !arrival.recovery || recoveryHandled) return
    recoveryHandled = true
    if (window.location.pathname !== '/reset-password') navigate('/reset-password', { replace: true })
  }, [loading, navigate])
  return null
}
