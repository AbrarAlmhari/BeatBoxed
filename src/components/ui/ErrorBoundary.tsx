import { Component, type ErrorInfo, type ReactNode } from 'react'
import { EmptyState, emptyActionClass } from './EmptyState'
import { logError } from '@/lib/log'

/**
 * Catches a page that crashes, so the rest of the app (the navigation, the
 * music) carries on. Give it a `key` that changes with the page, so moving
 * on clears it.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    logError('app', 'page crashed', { error, where: info.componentStack?.split('\n')[1]?.trim() })
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" className="mx-auto w-full max-w-2xl px-4 py-10">
        <EmptyState
          face="sad"
          title="This page hit a problem"
          detail="Reload to try again. Anything you already posted is safe."
          action={
            <button type="button" onClick={() => window.location.reload()} className={emptyActionClass}>
              Reload page
            </button>
          }
        />
      </div>
    )
  }
}
