import { useEffect, useLayoutEffect } from 'react'

const APP = 'Beatboxed'

/** Pages whose name never changes. The rest set their own (usePageTitle). */
const TITLES: Record<string, string> = {
  '/': 'Home',
  '/explore': 'Explore',
  '/explore/trending': 'Trending',
  '/explore/for-you': 'For You',
  '/explore/recent': 'Recently viewed',
  '/library': 'Library',
  '/profile': 'Profile',
  '/settings': 'Settings',
  '/settings/muted': 'Muted accounts',
  '/week': 'Song of the week',
  '/recap': 'Your month in music',
  '/notifications': 'Notifications',
  '/notifications/requests': 'Follow requests',
  '/now-playing': 'Now playing',
  '/welcome': 'Welcome',
  '/login': 'Log in',
  '/signup': 'Create your account',
  '/forgot-password': 'Forgot password',
  '/reset-password': 'Reset password',
}

const format = (name?: string | null) => (name ? `${name} · ${APP}` : APP)

/**
 * The tab's title for the current address. A layout effect, so it runs
 * before a page's own usePageTitle and never overwrites it.
 */
export function useRouteTitle(pathname: string) {
  useLayoutEffect(() => {
    document.title = format(TITLES[pathname.replace(/(.)\/$/, '$1')])
  }, [pathname])
}

/** A page's own title (a song, a person), once it's known. */
export function usePageTitle(name: string | null | undefined) {
  useEffect(() => {
    if (name) document.title = format(name)
  }, [name])
}
