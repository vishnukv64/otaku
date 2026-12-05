import { useRef, useEffect } from 'react'

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const
const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const

export type DayKey = (typeof DAYS)[number]

/** Get today's day key (e.g., "monday") */
export function getTodayKey(): DayKey {
  const jsDay = new Date().getDay() // 0=Sun, 1=Mon...
  // Map: Sun(0)->sunday, Mon(1)->monday, ...
  const mapped = jsDay === 0 ? 6 : jsDay - 1
  return DAYS[mapped]
}

interface DayTabsProps {
  activeDay: DayKey
  onDayChange: (day: DayKey) => void
  counts?: Partial<Record<DayKey, number>>
}

export function DayTabs({ activeDay, onDayChange, counts }: DayTabsProps): JSX.Element {
  const todayKey = getTodayKey()
  const scrollRef = useRef<HTMLDivElement>(null)
  const activeRef = useRef<HTMLButtonElement>(null)

  // Scroll active tab into view on mount
  useEffect(() => {
    activeRef.current?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' })
  }, [activeDay])

  return (
    <div
      ref={scrollRef}
      role="tablist"
      aria-label="Day"
      className="scrollbar-hide mb-[18px] flex gap-1 overflow-x-auto border-b border-rule"
    >
      {DAYS.map((day, i) => {
        const isActive = day === activeDay
        const isToday = day === todayKey
        const count = counts?.[day]

        return (
          <button
            key={day}
            ref={isActive ? activeRef : undefined}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onDayChange(day)}
            className={`inline-flex min-h-[46px] shrink-0 items-center gap-1.5 px-3.5 text-[15px] font-semibold whitespace-nowrap ${
              isActive
                ? 'text-ink shadow-[inset_0_-2px_0_var(--color-cobalt)]'
                : 'text-ink-2 hover:text-ink'
            }`}
          >
            {DAY_LABELS[i]}
            {isToday && <em className="font-display text-[13px] font-normal text-cobalt">Today</em>}
            {count !== undefined && <small className="text-xs text-ink-3">{count}</small>}
          </button>
        )
      })}
    </div>
  )
}
