/**
 * Phone schedule (mock: design/files/schedule.html). Desktop keeps SchedulePage.
 * The page title/back live in MobileAppBar, so this renders only the segment, filter, day strip and list.
 */
import { useState, useEffect, useCallback, useRef } from 'react'
import { Bell, BellOff, ChevronDown, Loader2, CalendarX, WifiOff } from 'lucide-react'
import {
  jikanSchedules,
  getLibraryEntry,
  initializeReleaseTrackingV2,
} from '@/utils/tauri-commands'
import type { SearchResult } from '@/types/extension'
import { DayTabs, getTodayKey, type DayKey } from './DayTabs'
import { getNextBroadcastDate, formatCountdown } from './ScheduleCard'
import { MediaDetailModal } from '@/components/media/MediaDetailModal'
import { AnimeSegment } from '@/components/browse/AnimeSegment'
import { BottomSheet, SheetOption } from '@/components/ui/BottomSheet'
import { filterNsfwContent } from '@/utils/nsfw-filter'
import { useSettingsStore } from '@/store/settingsStore'
import { useNetworkStatus } from '@/hooks/useNetworkStatus'
import { useProxiedImage } from '@/hooks/useProxiedImage'

type FilterMode = 'all' | 'library' | 'watching'

const FILTER_LABELS: Record<FilterMode, string> = {
  all: 'All Anime',
  library: 'My Library',
  watching: 'Watching Only',
}

const STATUS_LABELS: Record<string, string> = {
  watching: 'Watching',
  plan_to_watch: 'Plan to Watch',
  completed: 'Completed',
  on_hold: 'On Hold',
  dropped: 'Dropped',
}

interface DayData {
  results: SearchResult[]
  hasNextPage: boolean
  page: number
  libraryStatuses: Record<string, string | null>
}

const NOTIFY_KEY = 'otaku.schedule.notify'

function loadNotify(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(NOTIFY_KEY) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}

function emptyMessage(mode: FilterMode, day: DayKey): string {
  const name = day.charAt(0).toUpperCase() + day.slice(1)
  if (mode === 'library') return `None of your library anime air on ${name}`
  if (mode === 'watching') return `No anime you're watching airs on ${name}`
  return `No anime scheduled for ${name}`
}

function localTimeLine(a: SearchResult, next: Date | null): string | null {
  if (!next || !a.broadcast_time) return null
  const t = next.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
  return `${t} local · JST ${a.broadcast_time}`
}

export function MobileSchedule(): JSX.Element {
  const [activeDay, setActiveDay] = useState<DayKey>(getTodayKey())
  const [filterMode, setFilterMode] = useState<FilterMode>('all')
  const [filterOpen, setFilterOpen] = useState(false)
  const [dayCache, setDayCache] = useState<Partial<Record<DayKey, DayData>>>({})
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState(false)
  const [selected, setSelected] = useState<SearchResult | null>(null)
  const [notify, setNotify] = useState<Set<string>>(loadNotify)
  const token = useRef(0)
  const nsfwFilter = useSettingsStore((s) => s.nsfwFilter)
  const { isOnline } = useNetworkStatus()

  const fetchDay = useCallback(
    async (day: DayKey, page = 1) => {
      const t = ++token.current
      if (page === 1) setLoading(true)
      else setLoadingMore(true)
      setError(false)
      try {
        const data = await jikanSchedules(day, page, nsfwFilter)
        if (t !== token.current) return
        const results = filterNsfwContent(
          data.results,
          (i) => i.genres ?? [],
          nsfwFilter,
          (i) => i.title
        )
        const statuses: Record<string, string | null> = {}
        await Promise.all(
          results.map(async (a) => {
            try {
              statuses[a.id] = (await getLibraryEntry(a.id))?.status ?? null
            } catch {
              statuses[a.id] = null
            }
          })
        )
        if (t !== token.current) return
        setDayCache((prev) => {
          const old = prev[day]
          return {
            ...prev,
            [day]: {
              results: page === 1 ? results : [...(old?.results ?? []), ...results],
              hasNextPage: data.has_next_page,
              page,
              libraryStatuses: { ...(page === 1 ? {} : old?.libraryStatuses), ...statuses },
            },
          }
        })
      } catch (err) {
        console.error(`Failed to fetch schedule for ${day}:`, err)
        if (t === token.current) setError(true)
      } finally {
        if (t === token.current) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [nsfwFilter]
  )

  useEffect(() => {
    if (!dayCache[activeDay]) fetchDay(activeDay)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDay, fetchDay])

  // Turning on registers the show with the release checker (initializeReleaseTrackingV2, the same
  // call the detail screens use). There is no untrack command, so turning off only clears the local flag.
  const toggleNotify = (id: string) => {
    if (!notify.has(id)) {
      initializeReleaseTrackingV2(id, 'jikan', 'anime', 0).catch((e) =>
        console.error('Release tracking failed:', e)
      )
    }
    setNotify((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      localStorage.setItem(NOTIFY_KEY, JSON.stringify([...next]))
      return next
    })
  }

  const dayData = dayCache[activeDay]
  const items = (dayData?.results ?? []).filter((a) => {
    const s = dayData?.libraryStatuses[a.id]
    if (filterMode === 'library') return !!s
    if (filterMode === 'watching') return s === 'watching'
    return true
  })
  const counts: Partial<Record<DayKey, number>> = {}
  for (const [d, v] of Object.entries(dayCache)) counts[d as DayKey] = v.results.length

  return (
    <div className="pb-6">
      <AnimeSegment active="schedule" />
      <div className="mb-1 flex items-center justify-end px-4">
        <button
          onClick={() => setFilterOpen(true)}
          className="flex min-h-[44px] items-center gap-1.5 border border-rule-strong px-4 text-sm font-semibold text-ink"
        >
          {FILTER_LABELS[filterMode]}
          <ChevronDown size={14} />
        </button>
      </div>
      <DayTabs activeDay={activeDay} onDayChange={setActiveDay} counts={counts} />

      {!isOnline && (
        <div className="mx-4 mt-2 flex items-center gap-2 border-y border-rule py-2 text-xs text-ink-2">
          <WifiOff size={14} /> You are offline. Showing saved schedule.
        </div>
      )}

      <div className="px-4 pt-3">
        {loading ? (
          <div className="grid grid-cols-2 items-start gap-x-3 gap-y-5">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i}>
                <div className="aspect-[2/3] bg-raised" />
                <div className="mt-2.5 h-3 w-3/4 bg-raised" />
              </div>
            ))}
          </div>
        ) : error && !dayData ? (
          <div className="flex flex-col items-center py-16 text-center">
            <p className="font-display text-[22px] font-bold text-ink">
              Could not load the schedule
            </p>
            <p className="mt-1 text-sm text-ink-2">Check your connection and try again.</p>
            <button
              onClick={() => fetchDay(activeDay)}
              className="mt-4 min-h-[44px] bg-cobalt px-6 text-sm font-semibold text-on-accent"
            >
              Retry
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center py-16 text-center">
            <CalendarX className="mb-3 h-[34px] w-[34px] text-ink-3" />
            <p className="text-sm text-ink-2">{emptyMessage(filterMode, activeDay)}</p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 items-start gap-x-3 gap-y-5">
              {items.map((a) => (
                <AiringCard
                  key={a.id}
                  anime={a}
                  status={dayData?.libraryStatuses[a.id]}
                  notify={notify.has(a.id)}
                  onNotify={() => toggleNotify(a.id)}
                  onOpen={() => setSelected(a)}
                />
              ))}
            </div>
            {dayData?.hasNextPage && filterMode === 'all' && (
              <div className="mt-5 flex justify-center">
                <button
                  onClick={() => fetchDay(activeDay, dayData.page + 1)}
                  disabled={loadingMore}
                  className="min-h-[44px] border border-rule-strong px-8 text-sm font-semibold text-ink disabled:opacity-50"
                >
                  {loadingMore ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : 'Load More'}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      <BottomSheet isOpen={filterOpen} onClose={() => setFilterOpen(false)} title="Filter">
        {(Object.keys(FILTER_LABELS) as FilterMode[]).map((m) => (
          <SheetOption
            key={m}
            checked={filterMode === m}
            onClick={() => {
              setFilterMode(m)
              setFilterOpen(false)
            }}
          >
            {FILTER_LABELS[m]}
          </SheetOption>
        ))}
      </BottomSheet>

      {selected && <MediaDetailModal media={selected} isOpen onClose={() => setSelected(null)} />}
    </div>
  )
}

function AiringCard({
  anime,
  status,
  notify,
  onNotify,
  onOpen,
}: {
  anime: SearchResult
  status?: string | null
  notify: boolean
  onNotify: () => void
  onOpen: () => void
}) {
  const { src } = useProxiedImage(anime.cover_url || '')
  const next = getNextBroadcastDate(anime.broadcast_day, anime.broadcast_time)
  const cd = formatCountdown(next)
  const line = localTimeLine(anime, next)
  return (
    <div className="relative">
      <button onClick={onOpen} className="block w-full text-left">
        <div className="relative aspect-[2/3] overflow-hidden bg-raised">
          {src && <img src={src} alt="" className="h-full w-full object-cover" loading="lazy" />}
          {status && STATUS_LABELS[status] && (
            <span className="absolute bottom-2 left-2 bg-ink px-[7px] py-[5px] text-[11px] leading-none font-semibold text-paper">
              {STATUS_LABELS[status]}
            </span>
          )}
          {anime.media_type && (
            <span className="absolute top-0 right-0 bg-ink px-[7px] py-[5px] text-[11px] leading-none font-semibold text-paper">
              {anime.media_type}
            </span>
          )}
        </div>
        <div className="pt-2 pr-10">
          {cd.text && (
            <p
              className={`font-display text-[14px] italic ${cd.isAiring ? 'font-semibold text-cobalt' : cd.isPast ? 'text-ink-3' : 'text-ink-2'}`}
            >
              {cd.text}
            </p>
          )}
          <h3 className="line-clamp-2 font-display text-[16px] leading-tight font-semibold text-ink">
            {anime.title}
          </h3>
          <p className="mt-0.5 text-xs text-ink-3">
            {[
              anime.latest_episode
                ? `EP ${anime.latest_episode}`
                : anime.available_episodes
                  ? `${anime.available_episodes} EP`
                  : null,
              anime.rating ? `★ ${anime.rating.toFixed(1)}` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {line && <p className="truncate text-[11px] text-ink-3">{line}</p>}
        </div>
      </button>
      <button
        onClick={onNotify}
        aria-label={notify ? 'Turn off airing notification' : 'Notify me before airing'}
        aria-pressed={notify}
        className={`absolute right-0 bottom-0 flex h-11 w-11 items-center justify-center ${notify ? 'text-cobalt' : 'text-ink-3'}`}
      >
        {notify ? <Bell size={18} className="fill-current" /> : <BellOff size={18} />}
      </button>
    </div>
  )
}
