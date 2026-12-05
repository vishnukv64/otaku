import { useState, useEffect, useCallback, useRef } from 'react'
import { Calendar, ChevronDown, Loader2 } from 'lucide-react'
import { PageHead } from '@/components/you/PageHead'
import { toolBtn } from '@/components/you/toolBtn'
import { jikanSchedules, getLibraryEntry } from '@/utils/tauri-commands'
import type { SearchResult } from '@/types/extension'
import { DayTabs, getTodayKey, type DayKey } from './DayTabs'
import { ScheduleCard } from './ScheduleCard'
import { MediaDetailModal } from '@/components/media/MediaDetailModal'
import { filterNsfwContent } from '@/utils/nsfw-filter'
import { useSettingsStore } from '@/store/settingsStore'

type FilterMode = 'all' | 'library' | 'watching'

interface DayData {
  results: SearchResult[]
  hasNextPage: boolean
  page: number
  libraryStatuses: Record<string, string | null>
}

function capitalizeDay(day: string): string {
  return day.charAt(0).toUpperCase() + day.slice(1)
}

function getEmptyMessage(filterMode: FilterMode, activeDay: string): string {
  const dayName = capitalizeDay(activeDay)

  switch (filterMode) {
    case 'library':
      return `None of your library anime air on ${dayName}`
    case 'watching':
      return `No anime you're watching airs on ${dayName}`
    default:
      return `No anime scheduled for ${dayName}`
  }
}

export function SchedulePage(): JSX.Element {
  const [activeDay, setActiveDay] = useState<DayKey>(getTodayKey())
  const [filterMode, setFilterMode] = useState<FilterMode>('all')
  const [dayCache, setDayCache] = useState<Partial<Record<DayKey, DayData>>>({})
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [selectedAnime, setSelectedAnime] = useState<SearchResult | null>(null)
  const abortRef = useRef(0)
  const nsfwFilter = useSettingsStore((s) => s.nsfwFilter)

  const fetchDay = useCallback(
    async (day: DayKey, page: number = 1) => {
      const token = ++abortRef.current
      if (page === 1) setLoading(true)
      else setLoadingMore(true)

      try {
        const data = await jikanSchedules(day, page, nsfwFilter)
        if (token !== abortRef.current) return

        const results = filterNsfwContent(
          data.results,
          (item) => item.genres ?? [],
          nsfwFilter,
          (item) => item.title
        )

        // Batch check library status
        const statuses: Record<string, string | null> = {}
        await Promise.all(
          results.map(async (anime) => {
            try {
              const entry = await getLibraryEntry(anime.id)
              statuses[anime.id] = entry?.status ?? null
            } catch {
              statuses[anime.id] = null
            }
          })
        )

        if (token !== abortRef.current) return

        setDayCache((prev) => {
          const existing = prev[day]
          if (page === 1) {
            return {
              ...prev,
              [day]: { results, hasNextPage: data.has_next_page, page, libraryStatuses: statuses },
            }
          }
          return {
            ...prev,
            [day]: {
              results: [...(existing?.results ?? []), ...results],
              hasNextPage: data.has_next_page,
              page,
              libraryStatuses: { ...(existing?.libraryStatuses ?? {}), ...statuses },
            },
          }
        })
      } catch (err) {
        console.error(`Failed to fetch schedule for ${day}:`, err)
      } finally {
        if (token === abortRef.current) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [nsfwFilter]
  )

  useEffect(() => {
    if (!dayCache[activeDay]) {
      fetchDay(activeDay)
    }
  }, [activeDay, fetchDay])

  const dayData = dayCache[activeDay]

  const filteredResults = (dayData?.results ?? []).filter((anime) => {
    if (filterMode === 'all') return true
    const status = dayData?.libraryStatuses[anime.id]
    if (filterMode === 'library') return status !== null
    if (filterMode === 'watching') return status === 'watching'
    return true
  })

  function handleLoadMore(): void {
    if (dayData?.hasNextPage) {
      fetchDay(activeDay, (dayData.page ?? 1) + 1)
    }
  }

  const dayCounts: Partial<Record<DayKey, number>> = {}
  for (const [day, data] of Object.entries(dayCache)) {
    dayCounts[day as DayKey] = data.results.length
  }

  return (
    <div className="min-h-screen pb-20">
      <div className="px-4 sm:px-6 lg:px-14">
        <PageHead title="This Week" dek="Airing times in your timezone">
          <div className="relative">
            <select
              value={filterMode}
              onChange={(e) => setFilterMode(e.target.value as FilterMode)}
              aria-label="Filter"
              className="min-h-[44px] cursor-pointer appearance-none border border-rule bg-sheet pr-9 pl-3.5 text-[15px] text-ink focus:border-cobalt focus:outline-none"
            >
              <option value="all">All Anime</option>
              <option value="library">My Library</option>
              <option value="watching">Watching Only</option>
            </select>
            <ChevronDown
              className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-ink-2"
              aria-hidden="true"
            />
          </div>
        </PageHead>
        <DayTabs activeDay={activeDay} onDayChange={setActiveDay} counts={dayCounts} />
      </div>

      {/* Content */}
      <div className="px-4 pt-4 sm:px-6 lg:px-14">
        {loading ? (
          <SkeletonGrid />
        ) : filteredResults.length === 0 ? (
          <EmptyState message={getEmptyMessage(filterMode, activeDay)} />
        ) : (
          <>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] items-start gap-x-[18px] gap-y-[26px]">
              {filteredResults.map((anime) => (
                <ScheduleCard
                  key={anime.id}
                  anime={anime}
                  libraryStatus={dayData?.libraryStatuses[anime.id]}
                  onClick={() => setSelectedAnime(anime)}
                />
              ))}
            </div>
            {dayData?.hasNextPage && filterMode === 'all' && (
              <div className="mt-8 flex justify-center">
                <button onClick={handleLoadMore} disabled={loadingMore} className={toolBtn()}>
                  {loadingMore ? <Loader2 className="w-4 h-4 animate-spin mx-auto" /> : 'Load More'}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Detail Modal */}
      {selectedAnime && (
        <MediaDetailModal
          media={selectedAnime}
          isOpen={true}
          onClose={() => setSelectedAnime(null)}
        />
      )}
    </div>
  )
}

function SkeletonGrid(): JSX.Element {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] items-start gap-x-[18px] gap-y-[26px]">
      {Array.from({ length: 12 }).map((_, i) => (
        <div key={i}>
          <div className="aspect-[2/3] bg-raised" />
          <div className="mt-2.5 h-3 bg-raised w-3/4" />
          <div className="mt-1.5 h-2.5 bg-raised w-1/2" />
        </div>
      ))}
    </div>
  )
}

function EmptyState({ message }: { message: string }): JSX.Element {
  return (
    <div className="flex flex-col items-center justify-center py-16 text-center">
      <Calendar className="mb-3 h-[34px] w-[34px] text-ink-3" aria-hidden="true" />
      <p className="font-display text-[22px] font-bold text-ink">Nothing airs</p>
      <p className="mt-1.5 text-sm text-ink-2">{message}</p>
    </div>
  )
}
