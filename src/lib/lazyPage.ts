import { lazy, type ComponentType } from 'react'
import { logWarn } from './log'

// Pages take different props (or none); `any` lets each keep its own.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Page = ComponentType<any>
const loaders: (() => Promise<unknown>)[] = []

const RELOADED = 'beatboxed:reloaded-for-update'

/**
 * A page that downloads when it's first needed. After a new version goes
 * live, a tab left open still asks for the old files, which are gone: one
 * reload gets the new ones. Once only, so being offline can't loop.
 */
export function lazyPage<T extends Page>(load: () => Promise<{ default: T }>) {
  loaders.push(load)
  return lazy(async () => {
    try {
      const page = await load()
      sessionStorage.removeItem(RELOADED)
      return page
    } catch (err) {
      if (navigator.onLine && !sessionStorage.getItem(RELOADED)) {
        logWarn('app', 'page failed to download, reloading', { error: err })
        sessionStorage.setItem(RELOADED, '1')
        window.location.reload()
        return new Promise<{ default: T }>(() => {})
      }
      throw err
    }
  })
}

/**
 * Downloads the other pages once the first one has settled, so moving
 * around never waits. Skipped when the person asked to save data.
 */
export function preloadPages() {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  if (connection?.saveData) return
  const run = () => {
    // A page that fails here is simply asked for again when it's opened.
    for (const load of loaders) load().catch(() => {})
  }
  if ('requestIdleCallback' in window) window.requestIdleCallback(run, { timeout: 4000 })
  else setTimeout(run, 2000)
}
