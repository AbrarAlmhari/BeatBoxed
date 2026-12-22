import { Skeleton } from './Skeleton'

/** While a page's own code downloads: rarely seen, since pages are fetched ahead. */
export function PageLoading() {
  return (
    <div role="status" className="flex flex-col gap-5 pt-2">
      <span className="sr-only">Loading</span>
      <Skeleton tone="page" className="h-9 w-48" />
      <Skeleton tone="page" className="h-40 rounded-card" />
      <Skeleton tone="page" className="h-64 rounded-card" />
    </div>
  )
}
