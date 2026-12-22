import { NavLink } from 'react-router-dom'
import { PenLine, Search } from 'lucide-react'
import { useCreate } from '@/lib/create'
import { NAV_ITEMS } from '@/lib/nav'
import { cn } from '@/lib/cn'
import { Logo } from '@/components/ui/Logo'
import { useTapToTop } from '@/lib/scroll'

const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'

/**
 * Tablet and up. Hidden below `md`, where BottomTabBar takes over.
 * `md` renders an icon rail; `lg` expands to icon + label.
 */
export function Sidebar() {
  const tapToTop = useTapToTop()
  const create = useCreate()
  return (
    <aside
      className="fixed inset-y-0 left-0 z-30 hidden w-20 flex-col border-r border-white/5 bg-surface/60 px-3 py-6 backdrop-blur-xl md:flex lg:w-60 lg:px-4"
      aria-label="Primary"
    >
      <div className="mb-8 flex items-center justify-center px-2 lg:justify-start">
        <Logo variant="icon" glow="sm" className="size-9 shrink-0 lg:hidden" />
        <Logo
          variant="full"
          glow="md"
          className="hidden h-11 w-auto max-w-full lg:block"
        />
      </div>

      <button
        type="button"
        onClick={create.openSearch}
        title="Quick search (Ctrl K)"
        className="mb-4 flex min-h-11 items-center justify-center gap-3 rounded-button border border-line-strong bg-white/[0.03] text-muted-foreground transition-colors duration-200 ease-soft hover:bg-white/[0.07] hover:text-foreground lg:justify-start lg:px-3"
      >
        <Search className="size-[18px] shrink-0" strokeWidth={1.75} aria-hidden />
        <span className="sr-only text-body lg:not-sr-only">Quick search</span>
        <kbd aria-hidden className="ml-auto hidden rounded-md border border-line-strong px-1.5 py-0.5 font-sans text-[11px] lg:block">
          {MOD} K
        </kbd>
      </button>

      <nav className="flex flex-col gap-1">
        {NAV_ITEMS.map(({ label, to, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            data-tour={`nav-${label.toLowerCase()}`}
            end
            onClick={tapToTop(to)}
            title={label}
            className={({ isActive }) =>
              cn(
                'group relative flex items-center rounded-button transition-colors duration-200 ease-soft',
                'justify-center px-0 py-3 lg:justify-start lg:gap-3 lg:px-3',
                'hover:bg-white/5 active:scale-[0.98] motion-safe:transition-transform',
                isActive
                  ? 'bg-primary/12 text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )
            }
          >
            {({ isActive }) => (
              <>
                <span
                  aria-hidden
                  className={cn(
                    'absolute left-0 h-5 w-[3px] rounded-r-full bg-primary shadow-[0_0_10px_rgb(139_92_246/0.9)] transition-opacity duration-200',
                    isActive ? 'opacity-100' : 'opacity-0'
                  )}
                />
                <Icon
                  className={cn(
                    'size-[22px] shrink-0 transition-colors duration-200',
                    isActive && 'text-primary drop-shadow-[0_0_6px_rgb(139_92_246/0.6)]'
                  )}
                  strokeWidth={isActive ? 2.25 : 1.75}
                />
                <span className="hidden text-button lg:block">{label}</span>
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <button
        type="button"
        onClick={create.openComposer}
        title="New review"
        className="btn-primary mt-6 text-button transition-[filter,scale] duration-200 ease-soft hover:brightness-90 active:scale-[0.98]"
      >
        <PenLine className="size-[18px] shrink-0" strokeWidth={2} aria-hidden />
        <span className="sr-only lg:not-sr-only">New review</span>
      </button>
    </aside>
  )
}
