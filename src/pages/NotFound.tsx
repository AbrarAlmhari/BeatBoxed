import { Link } from 'react-router-dom'
import { EmptyState, emptyActionClass } from '@/components/ui/EmptyState'
import { usePageTitle } from '@/lib/pageTitle'

export default function NotFound() {
  usePageTitle('Page not found')
  return (
    <div className="mx-auto w-full max-w-2xl pt-6">
      <h1 className="sr-only">Page not found</h1>
      <EmptyState
        face="thinking-sticker"
        title="We can't find that page"
        detail="The link may be old or mistyped."
        action={
          <Link to="/" className={emptyActionClass}>
            Go to Home
          </Link>
        }
      />
    </div>
  )
}
