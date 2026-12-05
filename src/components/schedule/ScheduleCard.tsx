import type { SearchResult } from '@/types/extension'
import { useProxiedImage } from '@/hooks/useProxiedImage'

/** Convert Jikan broadcast day+time (JST) to a local Date for the upcoming occurrence */
export function getNextBroadcastDate(broadcastDay?: string, broadcastTime?: string): Date | null {
  if (!broadcastDay || !broadcastTime) return null

  const dayMap: Record<string, number> = {
    Sundays: 0,
    Mondays: 1,
    Tuesdays: 2,
    Wednesdays: 3,
    Thursdays: 4,
    Fridays: 5,
    Saturdays: 6,
  }
  const targetDayUTC = dayMap[broadcastDay]
  if (targetDayUTC === undefined) return null

  // Parse time (e.g., "01:30")
  const [hours, minutes] = broadcastTime.split(':').map(Number)
  if (isNaN(hours) || isNaN(minutes)) return null

  // Build a Date in JST (UTC+9), then find the next occurrence
  const now = new Date()
  const jstNow = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }))
  const jstTarget = new Date(jstNow)
  jstTarget.setHours(hours, minutes, 0, 0)

  // Set to the correct day of the week
  const currentDay = jstNow.getDay()
  let daysUntil = targetDayUTC - currentDay
  if (daysUntil < 0) daysUntil += 7
  if (daysUntil === 0 && jstTarget <= jstNow) daysUntil = 7
  jstTarget.setDate(jstTarget.getDate() + daysUntil)

  // Convert JST target back to local time
  return new Date(now.getTime() + (jstTarget.getTime() - jstNow.getTime()))
}

/** Format countdown for display */
export function formatCountdown(targetDate: Date | null): {
  text: string
  isPast: boolean
  isAiring: boolean
} {
  if (!targetDate) return { text: '', isPast: false, isAiring: false }

  const now = Date.now()
  const diff = targetDate.getTime() - now

  // "Airing now" window: 0 to -30 minutes
  if (diff <= 0 && diff > -30 * 60 * 1000) {
    return { text: 'Airing now', isPast: false, isAiring: true }
  }

  if (diff <= 0) {
    const absDiff = Math.abs(diff)
    const hours = Math.floor(absDiff / (1000 * 60 * 60))
    const minutes = Math.floor((absDiff / (1000 * 60)) % 60)
    if (hours > 0) return { text: `Aired ${hours}h ago`, isPast: true, isAiring: false }
    return { text: `Aired ${minutes}m ago`, isPast: true, isAiring: false }
  }

  const hours = Math.floor(diff / (1000 * 60 * 60))
  const minutes = Math.floor((diff / (1000 * 60)) % 60)

  if (hours >= 24) {
    const days = Math.floor(hours / 24)
    return { text: `Airs in ${days}d ${hours % 24}h`, isPast: false, isAiring: false }
  }
  if (hours > 0) return { text: `Airs in ${hours}h ${minutes}m`, isPast: false, isAiring: false }
  return { text: `Airs in ${minutes}m`, isPast: false, isAiring: false }
}

interface ScheduleCardProps {
  anime: SearchResult
  libraryStatus?: string | null
  onClick: () => void
}

const STATUS_LABELS: Record<string, string> = {
  watching: 'Watching',
  plan_to_watch: 'Plan to Watch',
  completed: 'Completed',
  on_hold: 'On Hold',
  dropped: 'Dropped',
}

export function ScheduleCard({ anime, libraryStatus, onClick }: ScheduleCardProps): JSX.Element {
  const { src: coverSrc } = useProxiedImage(anime.cover_url || '')
  const nextBroadcast = getNextBroadcastDate(anime.broadcast_day, anime.broadcast_time)
  const countdown = formatCountdown(nextBroadcast)
  const libBadge = libraryStatus ? STATUS_LABELS[libraryStatus] : null
  const meta = [
    anime.available_episodes ? `${anime.available_episodes} EP` : null,
    anime.rating ? `★ ${anime.rating.toFixed(1)}` : null,
    anime.studios?.[0] ?? null,
  ].filter(Boolean)

  return (
    <button type="button" onClick={onClick} className="group w-full min-w-0 text-left">
      <div className="relative aspect-[2/3] overflow-hidden bg-raised">
        {coverSrc && (
          <img src={coverSrc} alt="" className="h-full w-full object-cover" loading="lazy" />
        )}
        {libBadge && (
          <span className="absolute bottom-2 left-2 bg-ink px-[7px] py-[5px] text-[11px] leading-none font-semibold text-paper">
            {libBadge}
          </span>
        )}
        {anime.media_type && (
          <span className="absolute top-0 right-0 bg-ink px-[7px] py-[5px] text-[11px] leading-none font-semibold text-paper">
            {anime.media_type}
          </span>
        )}
      </div>
      {countdown.text && (
        <p
          className={`mt-2 font-display text-[15px] italic ${countdown.isAiring ? 'font-semibold text-cobalt' : 'text-ink-2'}`}
        >
          {countdown.text}
        </p>
      )}
      <h3 className="mt-0.5 line-clamp-2 font-display text-[18px] leading-tight font-semibold text-ink group-hover:underline">
        {anime.title}
      </h3>
      {meta.length > 0 && <p className="mt-1 text-[13px] text-ink-3">{meta.join(' · ')}</p>}
    </button>
  )
}
