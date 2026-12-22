import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { X } from 'lucide-react'
import { BeatieImage } from '@/components/beatie/BeatieImage'
import { useAuth } from '@/lib/auth'
import { countRatings, markRecapSeen, monthName, RECAP_MIN, recapToOffer, type MonthKey } from '@/lib/recap'
import { logWarn } from '@/lib/log'

/**
 * "Your November is ready": on Home in the first week of a month, for
 * people who rated enough in the last one. Opening or closing it hides it.
 */
export function RecapCard() {
  const { user } = useAuth()
  const [month, setMonth] = useState<MonthKey | null>(null)

  useEffect(() => {
    const offer = recapToOffer()
    if (!user || !offer) return
    let cancelled = false
    countRatings(user.id, offer)
      .then((n) => !cancelled && n >= RECAP_MIN && setMonth(offer))
      .catch((err: unknown) => logWarn('home', 'recap check failed', { error: err }))
    return () => {
      cancelled = true
    }
  }, [user])

  if (!month) return null
  return (
    <section
      aria-label="Monthly recap"
      className="relative flex items-center gap-4 rounded-card border border-primary/50 bg-gradient-to-br from-primary/20 to-primary/5 p-4 pr-12"
    >
      <BeatieImage mood="excited" size={56} className="shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col">
        <h2 className="text-card-title">Your {monthName(month)} in music is ready</h2>
        <Link
          to={`/recap?month=${month}`}
          className="inline-flex min-h-11 w-fit items-center text-button text-accent transition-colors duration-200 ease-soft hover:text-foreground"
        >
          See your top songs
        </Link>
      </div>
      <button
        type="button"
        onClick={() => {
          markRecapSeen(month)
          setMonth(null)
        }}
        aria-label="Dismiss"
        className="absolute right-1.5 top-1.5 grid size-11 place-items-center rounded-full text-muted-foreground transition-colors duration-200 ease-soft hover:text-foreground"
      >
        <X className="size-5" strokeWidth={1.75} />
      </button>
    </section>
  )
}
