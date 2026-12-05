/**
 * Library Route - User's Media Collection
 *
 * Displays user's anime/manga library organized by status
 * - Tabs: Watching, Completed, On Hold, Dropped, Plan to Watch
 * - Grid layout with MediaCards
 * - Filters and sorting
 */

import { displayTitle } from '@/utils/mediaHelpers'
import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState, useCallback, type ReactNode } from 'react'
import { AlertCircle, Download, Tv, BookOpen, Check, Heart, ListChecks, RotateCw } from 'lucide-react'
import { PageHead, Seg, toolBtn } from '@/components/you/PageHead'
import { formatBytes } from '@/components/mobile/you/ui'
import { getLibraryWithMedia, loadExtension, getDownloadsWithMedia, getDownloadedMangaWithMedia, getLibraryTagsWithCounts, getLibraryByTag, type LibraryEntryWithMedia, type LibraryStatus, type DownloadWithMedia, type DownloadedMangaWithMedia, type LibraryTagWithCount } from '@/utils/tauri-commands'
import { filterNsfwContent } from '@/utils/nsfw-filter'
import { MediaCard } from '@/components/media/MediaCard'
import { MediaDetailModal } from '@/components/media/MediaDetailModal'
import { MangaDetailModal } from '@/components/media/MangaDetailModal'
import { TagDropdown, TagManager, BulkActionBar } from '@/components/library'
import { ALLANIME_EXTENSION } from '@/extensions/allanime-extension'
import type { SearchResult } from '@/types/extension'
import { useSettingsStore } from '@/store/settingsStore'
import { isMobile } from '@/utils/platform'
import { MobileLibrary } from '@/components/mobile/you/MobileLibrary'
import { loadBundledMangaExtensions, resolveMangaExtensionId, type MangaExtensionIds } from '@/utils/manga-extensions'

export const Route = createFileRoute('/library')({
  component: LibraryScreen,
})

type MediaFilter = 'all' | 'anime' | 'manga'

const ANIME_TABS: { id: LibraryStatus | 'all' | 'downloaded'; label: string }[] = [
  { id: 'watching', label: 'Watching' },
  { id: 'completed', label: 'Completed' },
  { id: 'on_hold', label: 'On Hold' },
  { id: 'dropped', label: 'Dropped' },
  { id: 'plan_to_watch', label: 'Plan to Watch' },
  { id: 'downloaded', label: 'Downloaded' },
  { id: 'all', label: 'All' },
]

const MANGA_TABS: { id: LibraryStatus | 'all' | 'downloaded'; label: string }[] = [
  { id: 'reading', label: 'Reading' },
  { id: 'completed', label: 'Completed' },
  { id: 'on_hold', label: 'On Hold' },
  { id: 'dropped', label: 'Dropped' },
  { id: 'plan_to_read', label: 'Plan to Read' },
  { id: 'downloaded', label: 'Downloaded' },
  { id: 'all', label: 'All' },
]

function LibraryScreen() {
  const gridDensity = useSettingsStore((state) => state.gridDensity)
  const nsfwFilter = useSettingsStore((state) => state.nsfwFilter)
  const [extensionId, setExtensionId] = useState<string | null>(null)
  const [mangaExtensionIds, setMangaExtensionIds] = useState<Partial<MangaExtensionIds>>({})
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('anime')
  const [activeTab, setActiveTab] = useState<LibraryStatus | 'all' | 'downloaded'>('watching')
  const [library, setLibrary] = useState<LibraryEntryWithMedia[]>([])
  const [downloadedAnime, setDownloadedAnime] = useState<DownloadWithMedia[]>([])
  const [downloadedManga, setDownloadedManga] = useState<DownloadedMangaWithMedia[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedMedia, setSelectedMedia] = useState<SearchResult | null>(null)
  const [selectedMediaType, setSelectedMediaType] = useState<'anime' | 'manga'>('anime')
  const [selectedMangaExtensionId, setSelectedMangaExtensionId] = useState<string | null>(null)
  const [isModalOpen, setIsModalOpen] = useState(false)

  // Tag state
  const [tags, setTags] = useState<LibraryTagWithCount[]>([])
  const [selectedTagId, setSelectedTagId] = useState<number | null>(null)
  const [showTagManager, setShowTagManager] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  // Multi-select state
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set())

  // Grid density class mapping (extended for 4K displays)
  const gridClasses = {
    compact: 'grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-x-3 gap-y-5',
    comfortable: 'grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-x-[18px] gap-y-[26px]',
    spacious: 'grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-x-6 gap-y-8',
  }[gridDensity]

  // Load extensions on mount
  useEffect(() => {
    const initExtensions = async () => {
      try {
        const animeMetadata = await loadExtension(ALLANIME_EXTENSION)
        setExtensionId(animeMetadata.id)

        try {
          const mangaMetadata = await loadBundledMangaExtensions()
          setMangaExtensionIds(mangaMetadata)
        } catch (mangaErr) {
          console.error('Failed to load manga extension:', mangaErr)
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load extension')
      }
    }

    initExtensions()
  }, [])

  // Reset active tab when media filter changes
  useEffect(() => {
    if (mediaFilter === 'anime') {
      setActiveTab('watching')
    } else if (mediaFilter === 'manga') {
      setActiveTab('reading')
    }
    // Clear tag filter when switching media type
    setSelectedTagId(null)
  }, [mediaFilter])

  // Load tags on mount and when they change
  const loadTags = useCallback(async () => {
    try {
      const result = await getLibraryTagsWithCounts()
      setTags(result)
    } catch (err) {
      console.error('Failed to load tags:', err)
    }
  }, [])

  useEffect(() => {
    loadTags()
  }, [loadTags])

  // Load library for active tab, media filter, and tag filter
  useEffect(() => {
    const loadLibrary = async () => {
      setLoading(true)
      setError(null)
      try {
        if (activeTab === 'downloaded') {
          if (mediaFilter === 'manga') {
            // Load downloaded manga with media details
            const downloads = await getDownloadedMangaWithMedia()
            const filtered = filterNsfwContent(
              downloads,
              () => undefined,
              nsfwFilter,
              manga => manga.title || ''
            )
            setDownloadedManga(filtered)
          } else {
            // Load downloaded anime with media details
            const downloads = await getDownloadsWithMedia()
            setDownloadedAnime(downloads)
          }
        } else if (selectedTagId !== null) {
          // Load library filtered by tag
          const results = await getLibraryByTag(selectedTagId)

          // Filter by media type
          let filtered = results.filter(entry => {
            if (mediaFilter === 'all') return true
            return entry.media.media_type === mediaFilter
          })

          // Filter out NSFW content using genres and title keywords
          filtered = filterNsfwContent(
            filtered,
            entry => entry.media.genres,
            nsfwFilter,
            entry => `${entry.media.title || ''} ${entry.media.description || ''}`
          )

          setLibrary(filtered)
        } else {
          // Load from library by status
          const results = await getLibraryWithMedia(activeTab === 'all' ? undefined : activeTab)

          // Filter by media type
          let filtered = results.filter(entry => {
            if (mediaFilter === 'all') return true
            return entry.media.media_type === mediaFilter
          })

          // Filter out NSFW content using genres and title keywords
          filtered = filterNsfwContent(
            filtered,
            entry => entry.media.genres,
            nsfwFilter,
            entry => `${entry.media.title || ''} ${entry.media.description || ''}`
          )

          setLibrary(filtered)
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load library')
      } finally {
        setLoading(false)
      }
    }

    loadLibrary()
  }, [activeTab, mediaFilter, nsfwFilter, selectedTagId, reloadKey])

  // Per-tab counts (zine-library.html shows one on every tab, not just the open one).
  const [tabCounts, setTabCounts] = useState<Record<string, number>>({})
  useEffect(() => {
    let cancelled = false
    Promise.all([
      getLibraryWithMedia(),
      mediaFilter === 'manga'
        ? getDownloadedMangaWithMedia().then((d) => filterNsfwContent(d, () => undefined, nsfwFilter, (m) => m.title || '').length)
        : getDownloadsWithMedia().then((d) => d.length),
    ])
      .then(([all, downloaded]) => {
        if (cancelled) return
        const mine = filterNsfwContent(
          all.filter((e) => e.media.media_type === mediaFilter),
          (e) => e.media.genres,
          nsfwFilter,
          (e) => `${e.media.title || ''} ${e.media.description || ''}`
        )
        const next: Record<string, number> = { all: mine.length, downloaded }
        for (const e of mine) next[e.library_entry.status] = (next[e.library_entry.status] ?? 0) + 1
        setTabCounts(next)
      })
      .catch((err) => console.error('Failed to load library counts:', err))
    return () => {
      cancelled = true
    }
  }, [mediaFilter, nsfwFilter, reloadKey])

  const handleMediaClick = (entry: LibraryEntryWithMedia) => {
    // Convert to SearchResult for modal
    const media: SearchResult = {
      id: entry.media.id,
      title: entry.media.title,
      cover_url: entry.media.cover_url,
    }
    setSelectedMedia(media)
    setSelectedMediaType(entry.media.media_type === 'manga' ? 'manga' : 'anime')
    if (entry.media.media_type === 'manga') {
      setSelectedMangaExtensionId(resolveMangaExtensionId(entry.media.extension_id, mangaExtensionIds))
    } else {
      setSelectedMangaExtensionId(null)
    }
    setIsModalOpen(true)
  }

  const handleDownloadedClick = (anime: DownloadWithMedia) => {
    // Convert to SearchResult for modal
    const media: SearchResult = {
      id: anime.media_id,
      title: anime.title,
      cover_url: anime.cover_url,
    }
    setSelectedMedia(media)
    setSelectedMediaType('anime')
    setIsModalOpen(true)
  }

  const handleDownloadedMangaClick = (manga: DownloadedMangaWithMedia) => {
    // Convert to SearchResult for modal
    const media: SearchResult = {
      id: manga.media_id,
      title: manga.title,
      cover_url: manga.cover_url,
    }
    setSelectedMedia(media)
    setSelectedMediaType('manga')
    setSelectedMangaExtensionId(resolveMangaExtensionId(manga.extension_id, mangaExtensionIds))
    setIsModalOpen(true)
  }

  const handleCloseModal = () => {
    setIsModalOpen(false)
    setSelectedMedia(null)
    setSelectedMangaExtensionId(null)
    // Reload library and tags to reflect any changes
    const loadLibrary = async () => {
      try {
        // Reload tags in case they were modified
        await loadTags()

        if (activeTab === 'downloaded') {
          if (mediaFilter === 'manga') {
            const downloads = await getDownloadedMangaWithMedia()
            const filtered = filterNsfwContent(
              downloads,
              () => undefined,
              nsfwFilter,
              manga => manga.title || ''
            )
            setDownloadedManga(filtered)
          } else {
            const downloads = await getDownloadsWithMedia()
            setDownloadedAnime(downloads)
          }
        } else if (selectedTagId !== null) {
          // Reload by tag filter
          const results = await getLibraryByTag(selectedTagId)
          let filtered = results.filter(entry => {
            if (mediaFilter === 'all') return true
            return entry.media.media_type === mediaFilter
          })
          filtered = filterNsfwContent(
            filtered,
            entry => entry.media.genres,
            nsfwFilter,
            entry => `${entry.media.title || ''} ${entry.media.description || ''}`
          )
          setLibrary(filtered)
        } else {
          const results = await getLibraryWithMedia(activeTab === 'all' ? undefined : activeTab)
          let filtered = results.filter(entry => {
            if (mediaFilter === 'all') return true
            return entry.media.media_type === mediaFilter
          })
          // Filter out NSFW content using genres and title keywords
          filtered = filterNsfwContent(
            filtered,
            entry => entry.media.genres,
            nsfwFilter,
            entry => `${entry.media.title || ''} ${entry.media.description || ''}`
          )
          setLibrary(filtered)
        }
      } catch (err) {
        console.error('Failed to reload library:', err)
      }
    }
    loadLibrary()
  }

  // Selection handlers
  const toggleItemSelection = (mediaId: string) => {
    setSelectedItems(prev => {
      const next = new Set(prev)
      if (next.has(mediaId)) {
        next.delete(mediaId)
      } else {
        next.add(mediaId)
      }
      return next
    })
  }

  const selectAllItems = () => {
    setSelectedItems(new Set(library.map(entry => entry.media.id)))
  }

  const clearSelection = () => {
    setSelectedItems(new Set())
    setSelectionMode(false)
  }

  const handleBulkActionComplete = async () => {
    // Reload library and tags
    await loadTags()
    // Trigger a re-fetch by toggling a dependency
    const loadLibraryData = async () => {
      try {
        if (selectedTagId !== null) {
          const results = await getLibraryByTag(selectedTagId)
          let filtered = results.filter(entry => {
            if (mediaFilter === 'all') return true
            return entry.media.media_type === mediaFilter
          })
          filtered = filterNsfwContent(
            filtered,
            entry => entry.media.genres,
            nsfwFilter,
            entry => `${entry.media.title || ''} ${entry.media.description || ''}`
          )
          setLibrary(filtered)
        } else {
          const status = activeTab === 'all' || activeTab === 'downloaded' ? undefined : activeTab
          const results = await getLibraryWithMedia(status)
          let filtered = results.filter(entry => {
            if (mediaFilter === 'all') return true
            return entry.media.media_type === mediaFilter
          })
          filtered = filterNsfwContent(
            filtered,
            entry => entry.media.genres,
            nsfwFilter,
            entry => `${entry.media.title || ''} ${entry.media.description || ''}`
          )
          setLibrary(filtered)
        }
      } catch (err) {
        console.error('Failed to reload library:', err)
      }
    }
    await loadLibraryData()
  }

  // Get appropriate tabs based on media filter
  const currentTabs = mediaFilter === 'manga' ? MANGA_TABS : ANIME_TABS

  if (isMobile()) {
    return (
      <>
        <MobileLibrary
          mediaFilter={mediaFilter === 'manga' ? 'manga' : 'anime'}
          setMediaFilter={setMediaFilter}
          tabs={currentTabs}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          library={library}
          downloadedAnime={downloadedAnime}
          downloadedManga={downloadedManga}
          loading={loading}
          error={error}
          onRetry={() => setReloadKey((k) => k + 1)}
          tags={tags}
          selectedTagId={selectedTagId}
          onSelectTag={(id) => {
            setSelectedTagId(id)
            if (id !== null) setActiveTab('all')
          }}
          reloadTags={loadTags}
          reload={handleBulkActionComplete}
          selectionMode={selectionMode}
          setSelectionMode={setSelectionMode}
          selectedItems={selectedItems}
          toggleItem={toggleItemSelection}
          selectAll={selectAllItems}
          clearSelection={clearSelection}
          onOpen={handleMediaClick}
          onOpenDownloaded={handleDownloadedClick}
          onOpenDownloadedManga={handleDownloadedMangaClick}
        />
        {selectedMedia && selectedMediaType === 'anime' && extensionId && (
          <MediaDetailModal media={selectedMedia} extensionId={extensionId} isOpen={isModalOpen} onClose={handleCloseModal} onMediaChange={setSelectedMedia} />
        )}
        {selectedMedia && selectedMediaType === 'manga' && selectedMangaExtensionId && (
          <MangaDetailModal manga={selectedMedia} extensionId={selectedMangaExtensionId} onClose={handleCloseModal} />
        )}
      </>
    )
  }

  const downloadedCount = mediaFilter === 'manga' ? downloadedManga.length : downloadedAnime.length
  // The open tab uses its loaded list; a tag filter narrows only that list, so other tabs hide their count then.
  const tabCount = (id: (typeof currentTabs)[number]['id']) =>
    id === activeTab
      ? id === 'downloaded'
        ? downloadedCount
        : library.length
      : selectedTagId !== null
        ? 0
        : (tabCounts[id] ?? 0)
  const noun = mediaFilter === 'manga' ? 'manga' : 'anime'
  const statusLabel = (s: string) =>
    s === 'plan_to_watch' || s === 'plan_to_read' ? 'Plan' : s === 'on_hold' ? 'On Hold' : s.charAt(0).toUpperCase() + s.slice(1)
  const sizeBadge = (bytes: number) => (
    <span className="absolute top-0 right-0 z-[2] bg-ink px-[7px] py-[5px] text-[11px] leading-none font-semibold text-paper">
      {formatBytes(bytes)}
    </span>
  )

  return (
    <div className="mx-auto min-h-[calc(100vh-4rem)] max-w-4k px-4 pb-12 sm:px-6 lg:px-14">
      <PageHead
        title="Library"
        dek={`Everything you've saved${tags.length ? ` · ${tags.length} ${tags.length === 1 ? 'tag' : 'tags'}` : ''}`}
      >
        <Seg
          label="Media type"
          value={mediaFilter === 'manga' ? 'manga' : 'anime'}
          onChange={setMediaFilter}
          options={[
            { id: 'anime', label: 'Anime' },
            { id: 'manga', label: 'Manga' },
          ]}
        />
        <TagDropdown
          tags={tags}
          selectedTagId={selectedTagId}
          onSelectTag={(tagId) => {
            setSelectedTagId(tagId)
            // When filtering by tag, show all statuses
            if (tagId !== null) {
              setActiveTab('all')
            }
          }}
          onManageTags={() => setShowTagManager(true)}
        />
        {!loading && !error && library.length > 0 && activeTab !== 'downloaded' && (
          <button
            type="button"
            aria-pressed={selectionMode}
            onClick={() => (selectionMode ? clearSelection() : setSelectionMode(true))}
            className={toolBtn()}
          >
            <ListChecks className="h-[18px] w-[18px]" aria-hidden="true" />
            {selectionMode ? 'Cancel' : 'Select'}
          </button>
        )}
      </PageHead>

      {/* Status Tabs */}
      <div role="tablist" aria-label="Status" className="scrollbar-hide mb-[18px] flex gap-1 overflow-x-auto border-b border-rule">
        {currentTabs.map((tab) => {
          const n = tabCount(tab.id)
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex min-h-[46px] items-center gap-1.5 px-3.5 text-[15px] font-semibold whitespace-nowrap ${
                activeTab === tab.id ? 'text-ink shadow-[inset_0_-2px_0_var(--color-cobalt)]' : 'text-ink-2 hover:text-ink'
              }`}
            >
              {tab.label}
              {!loading && n > 0 && <small className="text-xs font-semibold text-ink-3">{n}</small>}
            </button>
          )
        })}
      </div>

      {selectionMode && (
        <div className="mb-4 flex items-center gap-3 text-[13px] text-ink-3">
          <button type="button" onClick={selectAllItems} className="min-h-[36px] border border-rule px-3 font-semibold text-ink hover:bg-hover">
            Select All ({library.length})
          </button>
          {selectedItems.size > 0 && <span>{selectedItems.size} selected</span>}
        </div>
      )}

      {/* Content */}
      {loading ? (
        <div className={`grid ${gridClasses}`} aria-busy="true" aria-label="Loading your library">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i}>
              <div className="aspect-[2/3] bg-raised" />
              <div className="mt-2.5 h-3 w-[72%] bg-raised" />
              <div className="mt-1.5 h-2.5 w-[44%] bg-raised" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div role="alert" className="flex items-center gap-3 border-y border-rule py-3 text-sm text-ink">
          <AlertCircle className="h-5 w-5 shrink-0 text-flag" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <b className="block">Couldn't load your library</b>
            <span className="text-ink-2">{error}</span>
          </span>
          <button type="button" onClick={() => setReloadKey((k) => k + 1)} className={toolBtn()}>
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            Retry
          </button>
        </div>
      ) : activeTab === 'downloaded' ? (
        downloadedCount === 0 ? (
          <LibraryEmpty
            icon={<Download className="h-[34px] w-[34px]" />}
            title={`No downloaded ${noun}`}
            text={
              mediaFilter === 'manga'
                ? "Download chapters from manga details to read them offline. They'll appear here."
                : "Download episodes from anime details to watch them offline. They'll appear here."
            }
          />
        ) : (
          <>
            <p className="mb-4 text-[13px] text-ink-3">
              {downloadedCount} {noun} on this device
            </p>
            <div className={`grid ${gridClasses}`}>
              {mediaFilter === 'manga'
                ? downloadedManga.map((manga) => (
                    <div key={manga.media_id} className="relative">
                      <MediaCard
                        media={{ id: manga.media_id, title: manga.title, cover_url: manga.cover_url }}
                        onClick={() => handleDownloadedMangaClick(manga)}
                      />
                      <span className="absolute top-0 left-0 z-[2] inline-flex items-center gap-1 bg-cobalt px-[7px] py-[5px] text-[11px] leading-none font-semibold text-on-accent">
                        <BookOpen size={12} aria-hidden="true" />
                        {manga.chapter_count} ch
                      </span>
                      {sizeBadge(manga.total_size)}
                    </div>
                  ))
                : downloadedAnime.map((anime) => (
                    <div key={anime.media_id} className="relative">
                      <MediaCard
                        media={{ id: anime.media_id, title: anime.title, cover_url: anime.cover_url }}
                        onClick={() => handleDownloadedClick(anime)}
                      />
                      <span className="absolute top-0 left-0 z-[2] inline-flex items-center gap-1 bg-cobalt px-[7px] py-[5px] text-[11px] leading-none font-semibold text-on-accent">
                        <Download size={12} aria-hidden="true" />
                        {anime.episode_count} ep
                      </span>
                      {sizeBadge(anime.total_size)}
                    </div>
                  ))}
            </div>
          </>
        )
      ) : library.length === 0 ? (
        <LibraryEmpty
          icon={mediaFilter === 'manga' ? <BookOpen className="h-[34px] w-[34px]" /> : <Tv className="h-[34px] w-[34px]" />}
          title={`No ${noun} in this list`}
          text={
            mediaFilter === 'manga'
              ? activeTab === 'reading'
                ? "You're not currently reading any manga. Start reading to add titles here!"
                : activeTab === 'completed'
                  ? "You haven't completed any manga yet. Keep reading!"
                  : activeTab === 'plan_to_read'
                    ? 'Your reading list is empty. Add manga from search or browse to start planning!'
                    : `Your ${currentTabs.find((t) => t.id === activeTab)?.label.toLowerCase()} list is empty.`
              : activeTab === 'watching'
                ? "You're not currently watching any anime. Start watching to add shows here!"
                : activeTab === 'completed'
                  ? "You haven't completed any anime yet. Keep watching!"
                  : activeTab === 'plan_to_watch'
                    ? 'Your watchlist is empty. Add anime from search or browse to start planning!'
                    : `Your ${currentTabs.find((t) => t.id === activeTab)?.label.toLowerCase()} list is empty.`
          }
        />
      ) : (
        <>
          <p className="mb-4 text-[13px] text-ink-3">
            {library.length} {library.length === 1 ? 'title' : 'titles'}
          </p>

          <div className={`grid ${gridClasses}`}>
            {library.map((entry) => {
              // Convert media entry to SearchResult for MediaCard
              const media: SearchResult = {
                id: entry.media.id,
                title: displayTitle(entry.media),
                cover_url: entry.media.cover_url,
              }
              const isSelected = selectedItems.has(entry.media.id)

              return (
                <div
                  key={entry.library_entry.media_id}
                  className={`relative ${selectionMode ? 'cursor-pointer' : ''} ${isSelected ? 'outline-2 outline-offset-2 outline-cobalt' : ''}`}
                  onClick={selectionMode ? () => toggleItemSelection(entry.media.id) : undefined}
                >
                  <MediaCard media={media} onClick={selectionMode ? undefined : () => handleMediaClick(entry)} />
                  {/* Status tag: only where the tab mixes statuses */}
                  {!selectionMode && entry.library_entry.status && (activeTab === 'all' || selectedTagId !== null) && (
                    <span className="absolute top-0 left-0 z-[2] bg-ink px-[7px] py-[5px] text-[11px] leading-none font-semibold text-paper">
                      {statusLabel(entry.library_entry.status)}
                    </span>
                  )}
                  {selectionMode && (
                    <span
                      aria-hidden="true"
                      className={`absolute top-2 right-2 z-10 grid h-7 w-7 place-items-center border-2 text-[#fff] ${
                        isSelected ? 'border-cobalt bg-cobalt' : 'border-[#fff] bg-[rgba(21,21,26,0.45)]'
                      }`}
                    >
                      {isSelected && <Check className="h-4 w-4" />}
                    </span>
                  )}
                  {entry.library_entry.favorite && !selectionMode && (
                    <span className="absolute top-0 right-0 z-[2] grid h-6 w-6 place-items-center bg-paper text-ink" aria-label="Favorite">
                      <Heart className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                    </span>
                  )}
                </div>
              )
            })}
          </div>
        </>
      )}

      {/* Media Detail Modal */}
      {selectedMedia && selectedMediaType === 'anime' && extensionId && (
        <MediaDetailModal
          media={selectedMedia}
          extensionId={extensionId}
          isOpen={isModalOpen}
          onClose={handleCloseModal}
          onMediaChange={setSelectedMedia}
        />
      )}

      {/* Manga Detail Modal */}
      {selectedMedia && selectedMediaType === 'manga' && selectedMangaExtensionId && (
        <MangaDetailModal
          manga={selectedMedia}
          extensionId={selectedMangaExtensionId}
          onClose={handleCloseModal}
        />
      )}

      {/* Tag Manager Modal */}
      <TagManager
        isOpen={showTagManager}
        onClose={() => setShowTagManager(false)}
        onTagsChange={loadTags}
      />

      {/* Bulk Action Bar */}
      {selectionMode && (
        <BulkActionBar
          selectedIds={selectedItems}
          mediaType={mediaFilter === 'manga' ? 'manga' : 'anime'}
          onClearSelection={clearSelection}
          onActionComplete={handleBulkActionComplete}
        />
      )}
    </div>
  )
}

function LibraryEmpty({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <div className="px-3 py-7 text-center">
      <div className="mx-auto w-fit text-ink-3" aria-hidden="true">
        {icon}
      </div>
      <h2 className="mt-2.5 mb-1.5 font-display text-[22px] leading-tight font-bold text-ink">{title}</h2>
      <p className="mx-auto max-w-[38ch] text-sm text-ink-2">{text}</p>
    </div>
  )
}
