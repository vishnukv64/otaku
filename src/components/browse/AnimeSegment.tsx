import { Link } from '@tanstack/react-router'

/**
 * Phone-only Discover | Schedule segmented control shown at the top of the Anime tab and Schedule.
 * Same square ink look as the phone `Segmented` (mobile/you/ui.tsx), but each half is a route link.
 */
export function AnimeSegment({ active }: { active: 'discover' | 'schedule' }) {
  const base = 'flex min-h-[44px] flex-1 items-center justify-center px-3 text-sm font-semibold'
  const on = 'bg-ink text-paper'
  const off = 'text-ink-2'
  return (
    <nav aria-label="Anime" className="mx-4 mt-2 mb-3 flex border border-ink">
      <Link
        to="/anime"
        aria-current={active === 'discover' ? 'page' : undefined}
        className={`${base} border-r border-ink ${active === 'discover' ? on : off}`}
      >
        Discover
      </Link>
      <Link
        to="/schedule"
        aria-current={active === 'schedule' ? 'page' : undefined}
        className={`${base} ${active === 'schedule' ? on : off}`}
      >
        Schedule
      </Link>
    </nav>
  )
}
