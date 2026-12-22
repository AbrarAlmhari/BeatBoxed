import { cn } from '@/lib/cn'
import type { Spread } from '@/lib/ratings'

/** How many people gave each number of stars, 5 down to 1. */
export function RatingBars({ spread, className }: { spread: Spread; className?: string }) {
  const max = Math.max(1, ...spread)
  return (
    <ul className={cn('flex min-w-0 flex-1 flex-col gap-1.5', className)} aria-label="Ratings by stars">
      {([5, 4, 3, 2, 1] as const).map((n) => (
        <li key={n} className="flex items-center gap-3 text-secondary text-muted-foreground">
          <span className="w-3 text-right">{n}</span>
          <span className="h-2 flex-1 overflow-hidden rounded-full bg-white/10" aria-hidden>
            <span
              className="block h-full origin-left rounded-full bg-star transition-transform duration-300 ease-soft motion-reduce:transition-none"
              style={{ transform: `scaleX(${spread[n - 1] / max})` }}
            />
          </span>
          <span className="w-6 text-right tabular-nums" aria-label={`${spread[n - 1]} ${n}-star ratings`}>
            {spread[n - 1]}
          </span>
        </li>
      ))}
    </ul>
  )
}
