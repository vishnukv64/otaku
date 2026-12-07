/**
 * Read Route - Manga Reader Page
 *
 * Full-screen manga reader with chapter navigation
 */

import { searchString } from '@/utils/mediaHelpers'
import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState, useRef } from 'react'
import { Loader2, X, Home, FileText, CircleAlert, RefreshCw } from 'lucide-react'
import { isMobile } from '@/utils/platform'
import { MangaReader } from '@/components/reader/MangaReader'
import { useSettingsStore } from '@/store/settingsStore'

// NSFW genres that should be blocked when filter is enabled
const NSFW_GENRES = [
  'hentai',
  'ecchi',
  'adult',
  'mature',
  'erotica',
  'smut',
  'adult cast',
  'sexual violence',
]
import {
  getMangaDetails,
  getChapterImages,
  saveMediaDetails,
  saveEpisodes,
  getCachedMediaDetails,
  getReadingProgress,
  isChapterDownloaded,
  getDownloadedChapterImages,
  type MediaEntry,
  type EpisodeEntry,
} from '@/utils/tauri-commands'
import { convertFileSrc } from '@tauri-apps/api/core'
import type { MangaDetails, ChapterImages } from '@/types/extension'
import { toastInfo } from '@/utils/notify'
import { resolveJikanToMangakakalot } from '@/utils/manga-extensions'

interface ReadSearch {
  extensionId: string
  mangaId: string
  chapterId?: string
  malId?: string
}

export const Route = createFileRoute('/read')({
  component: ReadPage,
  validateSearch: (search: Record<string, unknown>): ReadSearch => {
    return {
      extensionId: searchString(search.extensionId) ?? '',
      mangaId: searchString(search.mangaId) ?? '',
      chapterId: searchString(search.chapterId),
      malId: searchString(search.malId),
    }
  },
})

function ReadPage() {
  const { extensionId, mangaId, chapterId: initialChapterId, malId } = Route.useSearch()
  const nsfwFilter = useSettingsStore((state) => state.nsfwFilter)

  // Use the original route manga ID for tracking/history compatibility.
  const trackingId = malId || mangaId

  // Debug logging for ContinueReading navigation issues
  console.log('[Read] Mounted with params:', {
    extensionId,
    mangaId,
    initialChapterId,
    malId,
    trackingId,
  })

  const [details, setDetails] = useState<MangaDetails | null>(null)
  const [isNsfwBlocked, setIsNsfwBlocked] = useState(false)
  const [chapterImages, setChapterImages] = useState<ChapterImages | null>(null)
  const [currentChapterId, setCurrentChapterId] = useState<string>(initialChapterId || '')
  const [reloadKey, setReloadKey] = useState(0)
  const [offline, setOffline] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [resumePage, setResumePage] = useState<number>(1)
  const [readChapters, setReadChapters] = useState<Set<string>>(new Set())
  const shownResumeToastRef = useRef<string | null>(null)

  const needsResolution = /^\d+$/.test(mangaId)
  const [resolvedMangaId, setResolvedMangaId] = useState<string | null>(
    needsResolution ? null : mangaId
  )

  // Resolve old numeric manga IDs into Mangakakalot slugs using cached title / current title.
  useEffect(() => {
    if (!needsResolution) {
      setResolvedMangaId(mangaId)
      return
    }

    if (!extensionId) {
      setError('Missing extension ID or manga ID')
      setLoading(false)
      return
    }

    const resolve = async () => {
      try {
        let title = ''

        try {
          const cached = await getCachedMediaDetails(malId!)
          title = cached?.media.title || ''
        } catch (cacheErr) {
          console.warn('[Read] Cache lookup failed, will try title search:', cacheErr)
        }

        if (!title) {
          title = mangaId
        }

        const resolved = await resolveJikanToMangakakalot(extensionId, title)
        if (resolved) {
          setResolvedMangaId(resolved.id)
          return
        }

        console.error('[Read] Could not resolve Mangakakalot ID for legacy manga ID:', mangaId)
        setError('Could not find this manga for reading. Try opening it from the manga page.')
        setLoading(false)
      } catch (err) {
        console.error('[Read] Mangakakalot ID resolution failed:', err)
        setError('Failed to resolve manga source for reading')
        setLoading(false)
      }
    }

    resolve()
  }, [needsResolution, extensionId, malId, mangaId])

  const effectiveExtId = extensionId

  // Load manga details
  useEffect(() => {
    if (!effectiveExtId || !resolvedMangaId) {
      if (!extensionId || !mangaId) {
        setError('Missing extension ID or manga ID')
      }
      return
    }

    const loadDetails = async () => {
      let result: MangaDetails | null = null

      // Try to load from API first
      try {
        result = await getMangaDetails(effectiveExtId, resolvedMangaId, !nsfwFilter)
        console.log(
          '[Read] Manga details loaded:',
          result.title,
          '- Genres from API:',
          result.genres
        )

        // Check if content is NSFW and should be blocked
        if (nsfwFilter && result.genres) {
          const hasNsfwGenre = result.genres.some((genre) =>
            NSFW_GENRES.includes(genre.toLowerCase())
          )
          if (hasNsfwGenre) {
            setIsNsfwBlocked(true)
            setLoading(false)
            return
          }
        }

        // Sort chapters by number
        if (result.chapters) {
          result.chapters.sort((a, b) => a.number - b.number)
        }

        // Save media details to database for offline use
        try {
          const genresJson = result.genres ? JSON.stringify(result.genres) : undefined
          console.log('[Read] Saving media with genres:', genresJson)

          const mediaEntry: MediaEntry = {
            id: trackingId,
            extension_id: extensionId,
            title: result.title,
            english_name: result.english_name,
            native_name: result.native_name,
            description: result.description,
            cover_url: result.cover_url,
            banner_url: result.cover_url,
            trailer_url: undefined,
            media_type: 'manga',
            content_type: result.type,
            status: result.status,
            year: result.year,
            rating: result.rating,
            episode_count: result.chapters.length,
            episode_duration: undefined,
            season_quarter: undefined,
            season_year: undefined,
            aired_start_year: undefined,
            aired_start_month: undefined,
            aired_start_date: undefined,
            genres: genresJson,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          }
          await saveMediaDetails(mediaEntry, true)

          // Also cache chapters for offline reading
          if (result.chapters.length > 0) {
            const chapterEntries: EpisodeEntry[] = result.chapters.map((ch) => ({
              id: ch.id,
              media_id: trackingId,
              extension_id: extensionId,
              number: ch.number,
              title: ch.title,
              description: undefined,
              thumbnail_url: undefined,
              aired_date: undefined,
              duration: undefined,
            }))
            await saveEpisodes(trackingId, malId ? 'jikan' : extensionId, chapterEntries)
          }
        } catch (saveErr) {
          console.error('Failed to save media details:', saveErr)
        }
      } catch (apiErr) {
        console.warn('[Read] API failed, trying cache:', apiErr)

        // API failed - try to load from cache
        try {
          const cached = await getCachedMediaDetails(trackingId)
          if (cached && cached.episodes.length > 0) {
            // Convert cached data to MangaDetails format
            result = {
              id: cached.media.id,
              title: cached.media.title,
              english_name: cached.media.english_name,
              native_name: cached.media.native_name,
              description: cached.media.description,
              cover_url: cached.media.cover_url,
              type: cached.media.content_type,
              status: cached.media.status,
              year: cached.media.year,
              rating: cached.media.rating,
              genres: cached.media.genres ? JSON.parse(cached.media.genres) : [],
              chapters: cached.episodes.map((ch) => ({
                id: ch.id,
                number: ch.number,
                title: ch.title,
              })),
            }
            // Sort chapters
            result.chapters.sort((a, b) => a.number - b.number)
            console.log('[Read] Loaded from cache:', cached.episodes.length, 'chapters')
          }
        } catch (cacheErr) {
          console.error('[Read] Cache also failed:', cacheErr)
        }
      }

      // If we have no data from either source, show error
      if (!result) {
        setError('Failed to load manga details - no cached data available')
        setLoading(false)
        return
      }

      setDetails(result)

      // Set initial chapter or validate the provided chapter ID
      if (!initialChapterId && result.chapters.length > 0) {
        setCurrentChapterId(result.chapters[0].id)
      } else if (initialChapterId && result.chapters.length > 0) {
        // Validate that the saved chapter ID exists in the loaded chapters
        const chapterExists = result.chapters.some((ch) => ch.id === initialChapterId)
        if (!chapterExists) {
          // Chapter ID mismatch (AllAnime may have changed IDs, or manga was re-imported)
          // Try to find a chapter with matching number from reading progress
          console.warn(
            `[Read] Chapter ID "${initialChapterId}" not found in loaded chapters, falling back`
          )
          setCurrentChapterId(result.chapters[0].id)
        }
      } else if (result.chapters.length === 0) {
        setError('This manga has no available chapters')
        setLoading(false)
      }
    }

    loadDetails()
  }, [effectiveExtId, resolvedMangaId, trackingId, initialChapterId, nsfwFilter])

  // Get current chapter info
  const currentChapter = details?.chapters.find((ch) => ch.id === currentChapterId)
  const currentChapterIndex = details?.chapters.findIndex((ch) => ch.id === currentChapterId) ?? -1

  // Load chapter images and reading progress
  useEffect(() => {
    if (!effectiveExtId || !resolvedMangaId || !currentChapterId || !currentChapter) return

    const loadChapterData = async () => {
      setLoading(true)
      setError(null)
      setOffline(false)

      try {
        // Step 1: Load reading progress FIRST
        try {
          const progress = await getReadingProgress(currentChapterId)

          if (progress && progress.current_page > 1) {
            setResumePage(progress.current_page)

            // Only show toast once per chapter (avoid duplicates from effect re-runs)
            if (shownResumeToastRef.current !== currentChapterId) {
              shownResumeToastRef.current = currentChapterId
              // phone: MangaReader shows the mock's resume toast with Start over
              if (!isMobile())
                toastInfo('Resuming Reading', `Resuming from page ${progress.current_page}`)
            }

            // Mark as read if completed
            if (progress.completed) {
              setReadChapters((prev) => new Set(prev).add(currentChapterId))
            }
          } else {
            setResumePage(1)
          }
        } catch {
          setResumePage(1)
        }

        // Step 2: Check if chapter is downloaded first
        const downloaded = await isChapterDownloaded(trackingId, currentChapterId)

        if (downloaded) {
          // Load from local storage
          const localPaths = await getDownloadedChapterImages(trackingId, currentChapterId)

          if (localPaths.length > 0) {
            // Convert local file paths to asset URLs
            const localImages = localPaths.map((path, index) => ({
              url: convertFileSrc(path),
              page: index + 1,
            }))

            setChapterImages({
              images: localImages,
              total_pages: localImages.length,
              title: `Chapter ${currentChapter.number}`,
            })

            setOffline(true)
            toastInfo('Offline Mode', 'Reading from downloaded content')
            return
          }
        }

        // Step 3: Load chapter images from network
        const images = await getChapterImages(effectiveExtId, currentChapterId)
        setChapterImages(images)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load chapter images')
      } finally {
        setLoading(false)
      }
    }

    loadChapterData()
  }, [effectiveExtId, resolvedMangaId, trackingId, currentChapterId, currentChapter, reloadKey])

  const handleNextChapter = () => {
    if (!details || currentChapterIndex === -1) return

    const nextChapter = details.chapters[currentChapterIndex + 1]
    if (nextChapter) {
      setCurrentChapterId(nextChapter.id)
      setResumePage(1) // Reset to page 1 for new chapter
    }
  }

  const handlePreviousChapter = () => {
    if (!details || currentChapterIndex === -1) return

    const previousChapter = details.chapters[currentChapterIndex - 1]
    if (previousChapter) {
      setCurrentChapterId(previousChapter.id)
      setResumePage(1) // Reset to page 1 for new chapter
    }
  }

  const handleChapterSelect = (chapterId: string) => {
    setCurrentChapterId(chapterId)
    setResumePage(1) // Reset to page 1 for new chapter
  }

  const handleGoBack = () => {
    window.history.back()
  }

  return (
    // No top padding: the reader's brightness filter makes it the containing block for the
    // `fixed` chrome, so any offset here pushed the top bar down the screen.
    <div className="fixed inset-0 bg-paper text-ink z-50">
      {/* Reader Container */}
      <div className="w-full h-full">
        {loading && !isNsfwBlocked && (
          <div className="w-full h-full flex items-center justify-center bg-paper">
            {isMobile() ? (
              <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-[var(--color-surface)] border-t-[var(--color-accent-primary)]" />
            ) : (
              <Loader2 className="w-12 h-12 animate-spin text-[var(--color-accent-primary)]" />
            )}
          </div>
        )}

        {error && (
          <div className="w-full h-full flex flex-col items-center justify-center bg-paper text-ink px-8 text-center">
            {isMobile() && (
              <CircleAlert
                size={48}
                strokeWidth={1.5}
                className="mb-3 text-[var(--color-text-muted)]"
                aria-hidden="true"
              />
            )}
            <p
              className={isMobile() ? 'mb-1.5 font-display text-xl' : 'text-lg font-semibold mb-2'}
            >
              Error Loading Chapter
            </p>
            <p className="text-[var(--color-text-secondary)]">{error}</p>
            <div className="mt-5 flex gap-3 max-sm:w-[200px] max-sm:flex-col">
              <button
                type="button"
                onClick={() => setReloadKey((k) => k + 1)}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[var(--color-accent-primary)] px-5 text-sm font-semibold text-on-accent"
              >
                {isMobile() && <RefreshCw size={16} aria-hidden="true" />}
                Retry
              </button>
              <button
                type="button"
                onClick={handleGoBack}
                className="min-h-[44px] rounded-lg bg-white/10 px-5 text-sm max-sm:border max-sm:border-white/20 max-sm:bg-transparent"
              >
                {isMobile() ? 'Back to details' : 'Back'}
              </button>
            </div>
          </div>
        )}

        {/* NSFW Content Blocked */}
        {isNsfwBlocked && (
          <div className="w-full h-full flex flex-col items-center justify-center bg-paper text-ink">
            <div className="w-20 h-20 mb-6 rounded-full bg-flag/10 flex items-center justify-center">
              <X className="w-10 h-10 text-flag" />
            </div>
            <h2 className="text-2xl font-bold mb-3">Content Blocked</h2>
            <p className="text-[var(--color-text-secondary)] max-w-md text-center mb-6">
              This manga contains adult content and has been blocked by your NSFW filter settings.
            </p>
            <p className="text-sm text-[var(--color-text-muted)] mb-8">
              You can disable the NSFW filter in Settings to view this content.
            </p>
            <button
              onClick={handleGoBack}
              className="flex items-center gap-2 px-6 py-3 border border-rule-strong text-ink rounded-[var(--radius-sm)] hover:bg-hover transition-colors"
            >
              <Home className="w-5 h-5" />
              Go Back
            </button>
          </div>
        )}

        {!loading &&
          !error &&
          !isNsfwBlocked &&
          chapterImages &&
          chapterImages.images.length > 0 && (
            <MangaReader
              images={chapterImages.images}
              mangaId={trackingId}
              chapterId={currentChapterId}
              mangaTitle={details?.title}
              chapterTitle={currentChapter?.title || chapterImages.title}
              currentChapter={currentChapter?.number}
              hasNextChapter={
                currentChapterIndex >= 0 &&
                currentChapterIndex < (details?.chapters.length ?? 0) - 1
              }
              hasPreviousChapter={currentChapterIndex > 0}
              chapters={details?.chapters}
              onNextChapter={handleNextChapter}
              onPreviousChapter={handlePreviousChapter}
              onChapterSelect={handleChapterSelect}
              onGoBack={handleGoBack}
              initialPage={resumePage}
              readChapters={readChapters}
              offline={offline}
            />
          )}

        {!loading &&
          !error &&
          !isNsfwBlocked &&
          chapterImages &&
          chapterImages.images.length === 0 && (
            <div className="w-full h-full flex flex-col items-center justify-center bg-paper text-ink px-6 text-center">
              {isMobile() && <FileText size={40} className="mb-3 text-ink-2" aria-hidden="true" />}
              <p className="text-lg font-semibold mb-2">No Pages Available</p>
              <p className="text-[var(--color-text-secondary)]">
                This chapter does not have any available pages.
              </p>
              {isMobile() && (
                <button
                  type="button"
                  onClick={handleGoBack}
                  className="mt-5 min-h-[44px] w-[200px] rounded-lg border border-white/20 text-sm"
                >
                  Pick another chapter
                </button>
              )}
            </div>
          )}
      </div>
    </div>
  )
}
