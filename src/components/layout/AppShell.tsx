import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Suspense, useCallback, useEffect, useState } from 'react'
import { Sidebar } from './Sidebar'
import { BottomTabBar } from './BottomTabBar'
import { TopBar } from './TopBar'
import { ShortcutsHelp } from './ShortcutsHelp'
import { cn } from '@/lib/cn'
import { MiniPlayer } from '@/components/player/MiniPlayer'
import { BeatieTour } from '@/components/onboarding/BeatieTour'
import { PlayerProvider, usePlayer } from '@/lib/player'
import { FollowsProvider } from '@/lib/follows'
import { ToastProvider, useToast } from '@/lib/toast'
import { CreateProvider, useCreate } from '@/lib/create'
import { ErrorBoundary } from '@/components/ui/ErrorBoundary'
import { PageLoading } from '@/components/ui/PageLoading'
import { useScrollMemory } from '@/lib/scrollMemory'
import { useShortcuts } from '@/lib/shortcuts'

/**
 * The provider wraps the shell rather than a page, so audio survives
 * navigation between tabs.
 */
export function AppShell() {
  return (
    <FollowsProvider>
      <PlayerProvider>
        <ToastProvider>
          <CreateProvider>
            <ShellBody />
          </CreateProvider>
        </ToastProvider>
      </PlayerProvider>
    </FollowsProvider>
  )
}

function ShellBody() {
  const { pathname } = useLocation()
  const { current, toggle, unavailable } = usePlayer()
  const create = useCreate()
  // The mini player steps aside on Now Playing, so its space does too.
  const miniPlayerShown = Boolean(current) && pathname !== '/now-playing'

  useScrollMemory()
  const [helpOpen, setHelpOpen] = useState(false)
  const closeHelp = useCallback(() => setHelpOpen(false), [])
  useShortcuts({
    search: create.openSearch,
    write: create.openComposer,
    help: () => setHelpOpen(true),
    playPause: current && !unavailable ? () => toggle() : null,
  })

  // A page outside the shell can leave a message for the next one, e.g.
  // reset password's "Password updated" on Home: navigate(to, { state: {
  // toast } }). Shown once, then cleared so Back doesn't show it again.
  const location = useLocation()
  const navigate = useNavigate()
  const toast = useToast()
  const message = (location.state as { toast?: string } | null)?.toast
  useEffect(() => {
    if (!message) return
    toast.show({ message })
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null })
  }, [message, toast, navigate, location.pathname, location.search])

  return (
    <div className="min-h-dvh bg-background">
      <a
        href="#main"
        className="fixed left-3 top-3 z-[60] -translate-y-20 rounded-button bg-primary-solid px-4 py-3 text-button text-white focus:translate-y-0"
      >
        Skip to content
      </a>
      {/* No app-wide wash: each page brings its own PageGlow (or none). */}
      <Sidebar />

      <div className="relative md:pl-20 lg:pl-60">
        <main
          id="main"
          tabIndex={-1}
          className={cn(
            'mx-auto w-full max-w-[1400px] outline-none focus-visible:shadow-none px-4 pt-0 sm:px-6 lg:px-8',
            // Clear the bottom nav, and the mini player when it's showing.
            // Bar 60 + home indicator + 16; the mini player adds its own height.
            miniPlayerShown
              ? 'pb-[calc(140px+env(safe-area-inset-bottom))] md:pb-28'
              : 'pb-[calc(76px+env(safe-area-inset-bottom))] md:pb-12'
          )}
        >
          <TopBar />
          {/* Re-keying on pathname restarts the entrance animation per tab. */}
          <div key={pathname} className="animate-page-in pt-2">
            <ErrorBoundary>
              <Suspense fallback={<PageLoading />}>
                <Outlet />
              </Suspense>
            </ErrorBoundary>
          </div>
        </main>
      </div>

      <MiniPlayer />
      <ShortcutsHelp open={helpOpen} onClose={closeHelp} />
      {/* Opened from Home (after setup, the welcome card) or Settings. */}
      <BeatieTour />
      <BottomTabBar />
    </div>
  )
}
