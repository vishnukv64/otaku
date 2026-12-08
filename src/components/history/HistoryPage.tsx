/**
 * HistoryPage — Main history page with view toggle, type filter, search, and data loading.
 *
 * View toggle: "Timeline" | "Series" (pill switcher)
 * Type filter: "All" | "Anime" | "Manga" tabs
 * Search: debounced 300ms input
 * Clear All: confirmation dialog
 * Infinite scroll pagination (50 items per page)
 */

import { useState, useEffect, useCallback, useRef } from 'react'
import { Search, Trash2, Loader2, LayoutList, LayoutGrid, HatGlasses } from 'lucide-react'
import { PageHead, Seg } from '@/components/you/PageHead'
import { toolBtn } from '@/components/you/toolBtn'
import {
  getAllHistory,
  getHistoryGroupedByMedia,
  clearAllWatchHistory,
  clearAllReadingHistory,
  type HistoryEntry,
  type MediaHistorySummary,
} from '@/utils/tauri-commands'
import { useSettingsStore } from '@/store/settingsStore'
import { useIncognitoStore } from '@/store/incognitoStore'
import { filterNsfwContent } from '@/utils/nsfw-filter'
import { notifySuccess, notifyError } from '@/utils/notify'
import { TimelineView } from './TimelineView'
import { SeriesView } from './SeriesView'
import { isMobile } from '@/utils/platform'
import { ConfirmSheet, ErrorState } from '@/components/mobile/you/ui'

type ViewMode = 'timeline' | 'series'
type TypeFilter = 'all' | 'anime' | 'manga'

const PAGE_SIZE = 50

export function HistoryPage() {
  const nsfwFilter = useSettingsStore((state) => state.nsfwFilter)
  const incognito = useIncognitoStore((s) => s.on)

  const [viewMode, setViewMode] = useState<ViewMode>('timeline')
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')

  // Timeline state
  const [timelineEntries, setTimelineEntries] = useState<HistoryEntry[]>([])
  const [timelinePage, setTimelinePage] = useState(1)
  const [timelineHasMore, setTimelineHasMore] = useState(true)
  const [timelineLoading, setTimelineLoading] = useState(false)

  // Series state
  const [seriesSummaries, setSeriesSummaries] = useState<MediaHistorySummary[]>([])
  const [seriesPage, setSeriesPage] = useState(1)
  const [seriesHasMore, setSeriesHasMore] = useState(true)
  const [seriesLoading, setSeriesLoading] = useState(false)

  const [initialLoading, setInitialLoading] = useState(true)
  const [showClearConfirm, setShowClearConfirm] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const mobile = isMobile()

  // Debounce search
  const debounceRef = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => {
    debounceRef.current = setTimeout(() => {
      setDebouncedSearch(searchQuery)
    }, 300)
    return () => clearTimeout(debounceRef.current)
  }, [searchQuery])

  // Map type filter to backend param
  const mediaTypeParam = typeFilter === 'all' ? undefined : typeFilter
  const searchParam = debouncedSearch.trim() || undefined

  // Load timeline data
  const loadTimeline = useCallback(
    async (page: number, append: boolean) => {
      if (page === 1) setInitialLoading(true)
      setTimelineLoading(true)
      setLoadError(false)
      try {
        const results = await getAllHistory(page, PAGE_SIZE, mediaTypeParam, searchParam)
        const filtered = filterNsfwContent(
          results,
          (e) => e.media.genres,
          nsfwFilter,
          (e) => e.media.title
        )
        if (append) {
          setTimelineEntries((prev) => [...prev, ...filtered])
        } else {
          setTimelineEntries(filtered)
        }
        setTimelineHasMore(results.length === PAGE_SIZE)
      } catch (err) {
        console.error('Failed to load history:', err)
        setLoadError(true)
        notifyError('Error', 'Failed to load history')
      } finally {
        setTimelineLoading(false)
        setInitialLoading(false)
      }
    },
    [mediaTypeParam, searchParam, nsfwFilter]
  )

  // Load series data
  const loadSeries = useCallback(
    async (page: number, append: boolean) => {
      if (page === 1) setInitialLoading(true)
      setSeriesLoading(true)
      setLoadError(false)
      try {
        const results = await getHistoryGroupedByMedia(page, PAGE_SIZE, mediaTypeParam, searchParam)
        const filtered = filterNsfwContent(
          results,
          (s) => s.media.genres,
          nsfwFilter,
          (s) => s.media.title
        )
        if (append) {
          setSeriesSummaries((prev) => [...prev, ...filtered])
        } else {
          setSeriesSummaries(filtered)
        }
        setSeriesHasMore(results.length === PAGE_SIZE)
      } catch (err) {
        console.error('Failed to load series history:', err)
        setLoadError(true)
        notifyError('Error', 'Failed to load series history')
      } finally {
        setSeriesLoading(false)
        setInitialLoading(false)
      }
    },
    [mediaTypeParam, searchParam, nsfwFilter]
  )

  // Reset and reload when filters/search/view change
  useEffect(() => {
    setTimelinePage(1)
    setSeriesPage(1)
    if (viewMode === 'timeline') {
      loadTimeline(1, false)
    } else {
      loadSeries(1, false)
    }
  }, [viewMode, typeFilter, debouncedSearch, nsfwFilter, loadTimeline, loadSeries])

  // Infinite scroll handlers
  const handleTimelineLoadMore = useCallback(() => {
    const nextPage = timelinePage + 1
    setTimelinePage(nextPage)
    loadTimeline(nextPage, true)
  }, [timelinePage, loadTimeline])

  const handleSeriesLoadMore = useCallback(() => {
    const nextPage = seriesPage + 1
    setSeriesPage(nextPage)
    loadSeries(nextPage, true)
  }, [seriesPage, loadSeries])

  // Entry removed handler
  const handleEntryRemoved = useCallback((entry: HistoryEntry) => {
    // Remove from timeline
    setTimelineEntries((prev) =>
      prev.filter((e) => {
        if (entry.type === 'watch')
          return !(
            e.type === 'watch' &&
            e.episode_id === entry.episode_id &&
            e.media.id === entry.media.id
          )
        return !(
          e.type === 'read' &&
          e.chapter_id === entry.chapter_id &&
          e.media.id === entry.media.id
        )
      })
    )
  }, [])

  // Clear all history
  const handleClearAll = async () => {
    try {
      await Promise.all([clearAllWatchHistory(), clearAllReadingHistory()])
      setTimelineEntries([])
      setSeriesSummaries([])
      setShowClearConfirm(false)
      notifySuccess('Cleared', 'All history has been cleared')
    } catch (err) {
      console.error('Failed to clear history:', err)
      notifyError('Error', 'Failed to clear history')
    }
  }

  return (
    <div
      className={`mx-auto min-h-[calc(100vh-4rem)] max-w-4k px-4 sm:px-6 lg:px-14 ${mobile ? 'pt-2 pb-24' : 'pb-12'}`}
    >
      <PageHead title="History" dek="Your watch and reading activity">
        <Seg
          label="View"
          value={viewMode}
          onChange={setViewMode}
          className="max-sm:flex-1"
          options={[
            {
              id: 'timeline',
              label: (
                <>
                  <LayoutList className="h-4 w-4" aria-hidden="true" />
                  Timeline
                </>
              ),
            },
            {
              id: 'series',
              label: (
                <>
                  <LayoutGrid className="h-4 w-4" aria-hidden="true" />
                  Series
                </>
              ),
            },
          ]}
        />
        <Seg
          label="Type"
          value={typeFilter}
          onChange={setTypeFilter}
          className="max-sm:flex-1"
          options={[
            { id: 'all', label: 'All' },
            { id: 'anime', label: 'Anime' },
            { id: 'manga', label: 'Manga' },
          ]}
        />
        <label className="relative min-w-[200px] flex-1 max-sm:w-full md:max-w-[260px]">
          <span className="sr-only">Search history</span>
          <Search
            className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search history"
            className="min-h-[44px] w-full border border-rule bg-sheet pr-3 pl-9 text-[15px] text-ink placeholder:text-ink-3 focus:border-cobalt focus:outline-none"
          />
        </label>
        <button type="button" onClick={() => setShowClearConfirm(true)} className={toolBtn(true)}>
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          Clear All
        </button>
      </PageHead>

      {incognito && (
        <p
          role="note"
          className="mb-3.5 flex max-w-[72ch] items-start gap-2.5 border border-l-4 border-ink px-3.5 py-3 text-sm leading-[1.45] text-ink"
        >
          <HatGlasses size={18} className="mt-px flex-none" aria-hidden="true" />
          <span>
            <b>Incognito is on.</b> What you watch and read now won’t appear here, in Continue
            watching, in Stats or on your other devices.
          </span>
        </p>
      )}

      {/* Content */}
      {loadError && !initialLoading ? (
        <ErrorState
          message="Couldn't load your history."
          onRetry={() => (viewMode === 'timeline' ? loadTimeline(1, false) : loadSeries(1, false))}
        />
      ) : initialLoading ? (
        <div className="flex items-center justify-center gap-2 py-20 text-ink-2" role="status">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
          Loading history
        </div>
      ) : viewMode === 'timeline' ? (
        <TimelineView
          entries={timelineEntries}
          loading={timelineLoading}
          hasMore={timelineHasMore}
          onLoadMore={handleTimelineLoadMore}
          onEntryRemoved={handleEntryRemoved}
        />
      ) : (
        <SeriesView
          summaries={seriesSummaries}
          loading={seriesLoading}
          hasMore={seriesHasMore}
          onLoadMore={handleSeriesLoadMore}
          onEntryRemoved={handleEntryRemoved}
        />
      )}

      {mobile && (
        <ConfirmSheet
          isOpen={showClearConfirm}
          onClose={() => setShowClearConfirm(false)}
          title="Clear all history?"
          text="This permanently deletes all your watch and reading history. This can't be undone."
          confirmLabel="Clear history"
          onConfirm={handleClearAll}
        />
      )}
      {!mobile && showClearConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(21,21,26,0.5)]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="clear-history-title"
        >
          <div className="mx-4 w-full max-w-sm border-2 border-rule-strong bg-paper p-6">
            <h3
              id="clear-history-title"
              className="mb-2 font-display text-[24px] leading-tight font-bold text-ink"
            >
              Clear all history?
            </h3>
            <p className="mb-6 text-sm text-ink-2">
              This permanently deletes all your watch and reading history. This can't be undone.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowClearConfirm(false)}
                className={toolBtn()}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleClearAll}
                className="inline-flex min-h-[44px] items-center bg-flag px-4 text-[15px] font-semibold text-white"
              >
                Clear history
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
