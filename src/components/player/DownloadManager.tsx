/**
 * DownloadManager Component
 *
 * Modal displaying all active and completed downloads with progress tracking.
 *
 * Exports:
 * - DownloadPageContent: Standalone content (used by /downloads route on mobile)
 * - DownloadManager: Modal shell wrapping DownloadPageContent (used by TopNav on desktop)
 */

import { useEffect, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  X,
  Download,
  Trash2,
  CheckCircle,
  Loader2,
  Folder,
  BookOpen,
  Tv,
  Pause,
  Play,
  ChevronDown,
  EllipsisVertical,
  RefreshCw,
} from 'lucide-react'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { ask } from '@tauri-apps/plugin-dialog'
import {
  listDownloads,
  cancelDownload,
  pauseDownload,
  resumeDownload,
  deleteDownload,
  retryDownload,
  getFreeStorage,
  getTotalStorageUsed,
  clearCompletedDownloads,
  clearFailedDownloads,
  openDownloadsFolder,
  listAllChapterDownloads,
  cancelChapterDownload,
  deleteChapterDownload,
  clearCompletedChapterDownloads,
  clearFailedChapterDownloads,
  getCachedMediaDetails,
  type DownloadProgress,
  type ChapterDownloadWithTitle,
  type ChapterDownloadProgressEvent,
} from '@/utils/tauri-commands'
import { notifySuccess, notifyError } from '@/utils/notify'
import { useSettingsStore } from '@/store/settingsStore'
import { isMobile } from '@/utils/platform'
import { ConfirmSheet, Segmented } from '@/components/mobile/you/ui'
import { BottomSheet, SheetOption } from '@/components/ui/BottomSheet'

const DOWNLOAD_PROGRESS_EVENT = 'download-progress'
const CHAPTER_DOWNLOAD_PROGRESS_EVENT = 'chapter-download-progress'

interface DownloadManagerProps {
  isOpen: boolean
  onClose: () => void
}

interface DownloadPageContentProps {
  onNavigateAway?: () => void
}

interface DisplayDownloadProgress extends DownloadProgress {
  display_total_bytes?: number
  display_total_estimated?: boolean
}

interface GroupedDownloads {
  mediaId: string
  mediaTitle: string
  downloads: DisplayDownloadProgress[]
}

interface GroupedChapterDownloads {
  mediaId: string
  mediaTitle: string
  downloads: ChapterDownloadWithTitle[]
}

const MIN_ACTIVE_TOTAL_ESTIMATE_BYTES = 1024 * 1024

function withStableActiveDisplayTotal(
  download: DownloadProgress,
  previous?: DisplayDownloadProgress
): DisplayDownloadProgress {
  const isActive = download.status === 'downloading' || download.status === 'paused'
  if (!isActive || download.total_bytes > download.downloaded_bytes) {
    return download
  }

  if (
    previous?.display_total_estimated &&
    previous.display_total_bytes &&
    previous.display_total_bytes > download.downloaded_bytes
  ) {
    return {
      ...download,
      display_total_bytes: previous.display_total_bytes,
      display_total_estimated: true,
    }
  }

  if (
    download.downloaded_bytes < MIN_ACTIVE_TOTAL_ESTIMATE_BYTES ||
    download.percentage <= 0 ||
    download.percentage >= 100
  ) {
    return download
  }

  const estimatedTotal = Math.ceil(download.downloaded_bytes / (download.percentage / 100))
  if (!Number.isFinite(estimatedTotal) || estimatedTotal <= download.downloaded_bytes) {
    return download
  }

  return {
    ...download,
    display_total_bytes: estimatedTotal,
    display_total_estimated: true,
  }
}

function displayTotalBytes(download: DisplayDownloadProgress): number {
  return Math.max(
    download.display_total_bytes ?? 0,
    download.total_bytes,
    download.downloaded_bytes
  )
}

function withStableActiveDisplayTotals(
  downloads: DownloadProgress[],
  previousDownloads: DisplayDownloadProgress[] = []
): DisplayDownloadProgress[] {
  const previousById = new Map(previousDownloads.map((download) => [download.id, download]))
  return downloads.map((download) =>
    withStableActiveDisplayTotal(download, previousById.get(download.id))
  )
}

/**
 * Standalone download content — no modal wrapper, no backdrop, no fixed positioning.
 * Used directly by the /downloads route and mounted inside DownloadManager's modal shell.
 */
export function DownloadPageContent({ onNavigateAway }: DownloadPageContentProps) {
  const [downloads, setDownloads] = useState<DisplayDownloadProgress[]>([])
  const [chapterDownloads, setChapterDownloads] = useState<ChapterDownloadWithTitle[]>([])
  const [loading, setLoading] = useState(false)
  const [totalStorage, setTotalStorage] = useState(0)
  const [freeStorage, setFreeStorage] = useState(0)
  // Phone sheets: app-bar ⋯ menu ('app') or a row's ⋯ menu (download id)
  const [menu, setMenu] = useState<'app' | DisplayDownloadProgress | null>(null)
  const [activeTab, setActiveTab] = useState<string>('all')
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set())
  const [coverUrls, setCoverUrls] = useState<Record<string, string>>({})
  const navigate = useNavigate()
  const mobile = isMobile()
  const [mediaType, setMediaType] = useState<'anime' | 'manga'>('anime')
  const [confirmReq, setConfirmReq] = useState<{
    message: string
    resolve: (ok: boolean) => void
  } | null>(null)
  // Phone confirms in a bottom sheet (design: downloads.html); desktop keeps the native dialog.
  const confirmAsk = (
    message: string,
    opts?: { kind?: 'warning' | 'info' | 'error' }
  ): Promise<boolean> =>
    mobile ? new Promise((resolve) => setConfirmReq({ message, resolve })) : ask(message, opts)

  // Get custom download location from settings
  const customDownloadLocation = useSettingsStore((state) => state.downloadLocation)

  // Load static data once on mount
  useEffect(() => {
    const loadStaticData = async () => {
      try {
        const storage = await getTotalStorageUsed()
        setTotalStorage(storage)
        setFreeStorage(await getFreeStorage().catch(() => 0))
      } catch (error) {
        console.error('Failed to load static data:', error)
      }
    }

    loadStaticData()
  }, [customDownloadLocation])

  // Load downloads and listen for real-time events
  useEffect(() => {
    let isMounted = true
    let unlisten: UnlistenFn | null = null
    const downloadsMap = new Map<string, DisplayDownloadProgress>()
    const chapterDownloadsMap = new Map<string, ChapterDownloadWithTitle>()

    const fetchInitialDownloads = async () => {
      try {
        // Fetch both anime and manga downloads in parallel
        const [downloadsList, chaptersList] = await Promise.all([
          listDownloads(),
          listAllChapterDownloads(),
        ])

        if (isMounted) {
          downloadsList.forEach((d) => downloadsMap.set(d.id, withStableActiveDisplayTotal(d)))
          chaptersList.forEach((d) => chapterDownloadsMap.set(d.id, d))
          setDownloads(Array.from(downloadsMap.values()))
          setChapterDownloads(chaptersList)

          if (downloadsList.length > 0 || chaptersList.length > 0) {
            const storage = await getTotalStorageUsed()
            if (isMounted) setTotalStorage(storage)
          }

          // Fetch cover URLs for all unique media IDs
          const allMediaIds = new Set([
            ...downloadsList.map((d) => d.media_id),
            ...chaptersList.map((d) => d.media_id),
          ])
          const covers: Record<string, string> = {}
          await Promise.all(
            Array.from(allMediaIds).map(async (id) => {
              try {
                const details = await getCachedMediaDetails(id)
                if (details?.media?.cover_url) covers[id] = details.media.cover_url
              } catch {
                /* ignore */
              }
            })
          )
          if (isMounted && Object.keys(covers).length > 0) setCoverUrls(covers)
        }
      } catch (error) {
        console.error('Failed to load downloads:', error)
      } finally {
        if (isMounted) setLoading(false)
      }
    }

    const setupEventListener = async () => {
      unlisten = await listen<DownloadProgress>(DOWNLOAD_PROGRESS_EVENT, (event) => {
        if (!isMounted) return

        const progress = event.payload
        downloadsMap.set(
          progress.id,
          withStableActiveDisplayTotal(progress, downloadsMap.get(progress.id))
        )
        setDownloads(Array.from(downloadsMap.values()))

        // Update storage when a download completes
        if (progress.status === 'completed') {
          getTotalStorageUsed().then((storage) => {
            if (isMounted) setTotalStorage(storage)
          })
        }
      })
    }

    // SSE listener for chapter download progress
    let unlistenChapters: UnlistenFn | null = null
    const setupChapterEventListener = async () => {
      unlistenChapters = await listen<ChapterDownloadProgressEvent>(
        CHAPTER_DOWNLOAD_PROGRESS_EVENT,
        (event) => {
          if (!isMounted) return

          const progress = event.payload

          // Get existing entry to preserve media_title, or use a fallback
          const existing = chapterDownloadsMap.get(progress.id)
          const updatedEntry: ChapterDownloadWithTitle = {
            ...progress,
            media_title: existing?.media_title || progress.media_id.replace(/_/g, ' '),
          }

          chapterDownloadsMap.set(progress.id, updatedEntry)
          setChapterDownloads(Array.from(chapterDownloadsMap.values()))

          // Update storage when a download completes
          if (progress.status === 'completed') {
            getTotalStorageUsed().then((storage) => {
              if (isMounted) setTotalStorage(storage)
            })
          }
        }
      )
    }

    // Initial load
    setLoading(true)
    fetchInitialDownloads()
    setupEventListener()
    setupChapterEventListener()

    // Cleanup
    return () => {
      isMounted = false
      if (unlisten) {
        unlisten()
      }
      if (unlistenChapters) {
        unlistenChapters()
      }
    }
  }, [])

  const mediaMeta = (mediaId?: string) => {
    if (!mediaId) return undefined
    const cover = coverUrls[mediaId]
    return {
      metadata: {
        media_id: mediaId,
        ...(cover ? { thumbnail: cover, image: cover } : {}),
      },
    }
  }

  const handleCancel = async (downloadId: string) => {
    const download = downloads.find((d) => d.id === downloadId)
    const displayName = download ? `Episode ${download.episode_number}` : 'Download'
    try {
      await cancelDownload(downloadId)
      // Refresh downloads
      const result = await listDownloads()
      setDownloads(withStableActiveDisplayTotals(result, downloads))
      notifySuccess('Download Cancelled', `Cancelled ${displayName}`, mediaMeta(download?.media_id))
    } catch (error) {
      console.error('Failed to cancel download:', error)
      notifyError('Cancel Failed', `Failed to cancel ${displayName}`, mediaMeta(download?.media_id))
    }
  }

  const handlePause = async (downloadId: string) => {
    const download = downloads.find((d) => d.id === downloadId)
    const displayName = download ? `Episode ${download.episode_number}` : 'Download'
    try {
      await pauseDownload(downloadId)
      notifySuccess('Download Paused', `Paused ${displayName}`, mediaMeta(download?.media_id))
    } catch (error) {
      console.error('Failed to pause download:', error)
      notifyError('Pause Failed', `Failed to pause ${displayName}`, mediaMeta(download?.media_id))
    }
  }

  const handleResume = async (downloadId: string) => {
    const download = downloads.find((d) => d.id === downloadId)
    const displayName = download ? `Episode ${download.episode_number}` : 'Download'
    try {
      await resumeDownload(downloadId)
      notifySuccess('Download Resumed', `Resumed ${displayName}`, mediaMeta(download?.media_id))
    } catch (error) {
      console.error('Failed to resume download:', error)
      notifyError('Resume Failed', `Failed to resume ${displayName}`, mediaMeta(download?.media_id))
    }
  }

  const handleDelete = async (downloadId: string, filename: string) => {
    const download = downloads.find((d) => d.id === downloadId)
    // Extract a cleaner display name from filename (e.g., "Anime_Name_EP1.mp4" -> "Anime Name EP1")
    const cleanFilename = filename.replace(/_/g, ' ').replace(/\.[^/.]+$/, '')
    const displayName = download ? `Episode ${download.episode_number}` : cleanFilename

    const confirmMessage =
      download && download.status !== 'completed'
        ? `Remove "${cleanFilename}" and delete any partial file?`
        : `Delete "${cleanFilename}"? This will permanently remove the file.`
    const confirmed = await confirmAsk(confirmMessage, { kind: 'warning' })
    if (!confirmed) return

    try {
      await deleteDownload(downloadId)
      // Refresh downloads
      const [downloadsList, storage] = await Promise.all([listDownloads(), getTotalStorageUsed()])
      setDownloads(withStableActiveDisplayTotals(downloadsList, downloads))
      setTotalStorage(storage)
      notifySuccess('Download Deleted', `Deleted "${cleanFilename}"`, mediaMeta(download?.media_id))
    } catch (error) {
      console.error('Failed to delete download:', error)
      notifyError('Delete Failed', `Failed to delete ${displayName}`, mediaMeta(download?.media_id))
    }
  }

  const handleClearCompleted = async () => {
    const completedEpisodeCount = downloads.filter((d) => d.status === 'completed').length
    const completedChapterCount = chapterDownloads.filter((d) => d.status === 'completed').length
    const completedCount = completedEpisodeCount + completedChapterCount
    if (completedCount === 0) {
      notifyError('No Downloads', 'No completed downloads to clear')
      return
    }

    const confirmed = await confirmAsk(
      `Clear ${completedCount} completed download(s) from the list? Files will not be deleted.`
    )
    if (!confirmed) return

    try {
      await Promise.all([
        completedEpisodeCount > 0 ? clearCompletedDownloads() : Promise.resolve(),
        completedChapterCount > 0 ? clearCompletedChapterDownloads() : Promise.resolve(),
      ])
      const [downloadsList, chaptersList] = await Promise.all([
        listDownloads(),
        listAllChapterDownloads(),
      ])
      setDownloads(withStableActiveDisplayTotals(downloadsList, downloads))
      setChapterDownloads(chaptersList)
      notifySuccess('Downloads Cleared', `Cleared ${completedCount} completed download(s)`)
    } catch (error) {
      console.error('Failed to clear completed downloads:', error)
      notifyError('Clear Failed', 'Failed to clear completed downloads')
    }
  }

  const handleClearFailed = async () => {
    const failedEpisodeCount = downloads.filter((d) => d.status === 'failed').length
    const failedChapterCount = chapterDownloads.filter((d) => d.status === 'failed').length
    const failedCount = failedEpisodeCount + failedChapterCount
    if (failedCount === 0) {
      notifyError('No Downloads', 'No failed downloads to clear')
      return
    }

    const confirmed = await confirmAsk(`Clear ${failedCount} failed download(s) from the list?`)
    if (!confirmed) return

    try {
      await Promise.all([
        failedEpisodeCount > 0 ? clearFailedDownloads() : Promise.resolve(),
        failedChapterCount > 0 ? clearFailedChapterDownloads() : Promise.resolve(),
      ])
      const [downloadsList, chaptersList] = await Promise.all([
        listDownloads(),
        listAllChapterDownloads(),
      ])
      setDownloads(withStableActiveDisplayTotals(downloadsList, downloads))
      setChapterDownloads(chaptersList)
      notifySuccess('Downloads Cleared', `Cleared ${failedCount} failed download(s)`)
    } catch (error) {
      console.error('Failed to clear failed downloads:', error)
      notifyError('Clear Failed', 'Failed to clear failed downloads')
    }
  }

  const handleOpenFolder = async () => {
    try {
      // Pass custom location if set, otherwise backend will use default
      await openDownloadsFolder(customDownloadLocation || undefined)
      notifySuccess('Folder Opened', 'Downloads folder opened')
    } catch (error) {
      console.error('Failed to open folder:', error)
      notifyError(
        'Open Failed',
        'Failed to open folder: ' + (error instanceof Error ? error.message : String(error))
      )
    }
  }

  const handleDeleteAnime = async (mediaId: string, mediaTitle: string) => {
    const animeDownloads = downloads.filter((d) => d.media_id === mediaId)

    if (animeDownloads.length === 0) {
      notifyError('No Downloads', 'No downloads to delete')
      return
    }

    const completedInGroup = animeDownloads.filter((d) => d.status === 'completed').length
    const inFlightInGroup = animeDownloads.length - completedInGroup
    const summary =
      inFlightInGroup > 0
        ? `Are you sure you want to delete all ${animeDownloads.length} episode${animeDownloads.length > 1 ? 's' : ''} for "${mediaTitle}"? This removes ${completedInGroup} completed file${completedInGroup === 1 ? '' : 's'} and ${inFlightInGroup} in-progress download${inFlightInGroup === 1 ? '' : 's'} (partial files will also be removed).`
        : `Are you sure you want to delete all episodes for "${mediaTitle}"? This will permanently remove ${animeDownloads.length} file(s).`

    const confirmed = await confirmAsk(summary, { kind: 'warning' })
    if (!confirmed) return

    try {
      await Promise.all(animeDownloads.map((d) => deleteDownload(d.id)))

      const [downloadsList, storage] = await Promise.all([listDownloads(), getTotalStorageUsed()])
      setDownloads(withStableActiveDisplayTotals(downloadsList, downloads))
      setTotalStorage(storage)

      notifySuccess(
        mediaTitle,
        `Deleted ${animeDownloads.length} episode${animeDownloads.length > 1 ? 's' : ''}`,
        mediaMeta(mediaId)
      )
    } catch (error) {
      console.error('Failed to delete anime downloads:', error)
      notifyError(mediaTitle, 'Failed to delete some episodes', mediaMeta(mediaId))
    }
  }

  const handleCancelChapter = async (mediaId: string, chapterId: string) => {
    const chapter = chapterDownloads.find(
      (d) => d.media_id === mediaId && d.chapter_id === chapterId
    )
    const displayName = chapter ? `${chapter.media_title} Ch.${chapter.chapter_number}` : 'Chapter'
    try {
      await cancelChapterDownload(mediaId, chapterId)
      // Refresh chapter downloads
      const result = await listAllChapterDownloads()
      setChapterDownloads(result)
      notifySuccess('Download Cancelled', `Cancelled "${displayName}"`, mediaMeta(mediaId))
    } catch (error) {
      console.error('Failed to cancel chapter download:', error)
      notifyError('Cancel Failed', `Failed to cancel "${displayName}"`, mediaMeta(mediaId))
    }
  }

  const handleDeleteChapter = async (mediaId: string, chapterId: string) => {
    const chapter = chapterDownloads.find(
      (d) => d.media_id === mediaId && d.chapter_id === chapterId
    )
    const displayName = chapter ? `${chapter.media_title} Ch.${chapter.chapter_number}` : 'Chapter'

    const confirmed = await confirmAsk(
      `Delete "${displayName}"? This will permanently remove the downloaded images.`,
      { kind: 'warning' }
    )
    if (!confirmed) return

    try {
      await deleteChapterDownload(mediaId, chapterId)

      // Refresh chapter downloads
      const [chaptersList, storage] = await Promise.all([
        listAllChapterDownloads(),
        getTotalStorageUsed(),
      ])
      setChapterDownloads(chaptersList)
      setTotalStorage(storage)

      notifySuccess('Chapter Deleted', `Deleted "${displayName}"`, mediaMeta(mediaId))
    } catch (error) {
      console.error('Failed to delete chapter:', error)
      notifyError('Delete Failed', `Failed to delete "${displayName}"`, mediaMeta(mediaId))
    }
  }

  const handleDeleteManga = async (mediaId: string, mediaTitle: string) => {
    const mangaChapters = chapterDownloads.filter((d) => d.media_id === mediaId)

    if (mangaChapters.length === 0) {
      notifyError('No Downloads', `No downloads for "${mediaTitle}"`)
      return
    }

    const completedInGroup = mangaChapters.filter((d) => d.status === 'completed').length
    const inFlightInGroup = mangaChapters.length - completedInGroup
    const summary =
      inFlightInGroup > 0
        ? `Are you sure you want to delete all ${mangaChapters.length} chapter${mangaChapters.length > 1 ? 's' : ''} for "${mediaTitle}"? This removes ${completedInGroup} completed chapter${completedInGroup === 1 ? '' : 's'} and ${inFlightInGroup} in-progress download${inFlightInGroup === 1 ? '' : 's'} (partial files will also be removed).`
        : `Are you sure you want to delete all chapters for "${mediaTitle}"? This will permanently remove ${mangaChapters.length} chapter(s).`

    const confirmed = await confirmAsk(summary, { kind: 'warning' })
    if (!confirmed) return

    try {
      await Promise.all(mangaChapters.map((d) => deleteChapterDownload(d.media_id, d.chapter_id)))

      const [chaptersList, storage] = await Promise.all([
        listAllChapterDownloads(),
        getTotalStorageUsed(),
      ])
      setChapterDownloads(chaptersList)
      setTotalStorage(storage)

      notifySuccess(
        mediaTitle,
        `Deleted ${mangaChapters.length} chapter${mangaChapters.length > 1 ? 's' : ''}`,
        mediaMeta(mediaId)
      )
    } catch (error) {
      console.error('Failed to delete manga chapters:', error)
      notifyError(mediaTitle, 'Failed to delete some chapters', mediaMeta(mediaId))
    }
  }

  const handlePlayEpisode = (mediaId: string, episodeId: string) => {
    navigate({
      to: '/watch',
      search: {
        malId: mediaId,
        episodeId: episodeId,
      },
    })
    onNavigateAway?.()
  }

  const handleRetry = async (downloadId: string) => {
    const download = downloads.find((d) => d.id === downloadId)
    try {
      await retryDownload(downloadId)
      setDownloads(withStableActiveDisplayTotals(await listDownloads(), downloads))
    } catch (error) {
      console.error('Failed to retry download:', error)
      notifyError(
        'Retry Failed',
        `Failed to retry Episode ${download?.episode_number ?? ''}`,
        mediaMeta(download?.media_id)
      )
    }
  }

  useEffect(() => {
    if (!mobile) return
    const open = () => setMenu('app')
    window.addEventListener('downloads:menu', open)
    return () => window.removeEventListener('downloads:menu', open)
  }, [mobile])

  const handlePauseAll = async () => {
    const activeDownloads = downloads.filter((d) => d.status === 'downloading')
    if (activeDownloads.length === 0) return
    try {
      await Promise.all(activeDownloads.map((d) => pauseDownload(d.id)))
      const downloadsList = await listDownloads()
      setDownloads(withStableActiveDisplayTotals(downloadsList, downloads))
      notifySuccess('Downloads Paused', `Paused ${activeDownloads.length} download(s)`)
    } catch {
      notifyError('Pause Failed', 'Failed to pause some downloads')
    }
  }

  const handleResumeAll = async () => {
    const pausedDownloads = downloads.filter((d) => d.status === 'paused')
    if (pausedDownloads.length === 0) return
    try {
      await Promise.all(pausedDownloads.map((d) => resumeDownload(d.id)))
      const downloadsList = await listDownloads()
      setDownloads(withStableActiveDisplayTotals(downloadsList, downloads))
      notifySuccess('Downloads Resumed', `Resumed ${pausedDownloads.length} download(s)`)
    } catch {
      notifyError('Resume Failed', 'Failed to resume some downloads')
    }
  }

  const toggleGroup = (groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(groupId)) next.delete(groupId)
      else next.add(groupId)
      return next
    })
  }

  // Group downloads by anime
  const groupedDownloads: GroupedDownloads[] = downloads.reduce((groups, download) => {
    const existing = groups.find((g) => g.mediaId === download.media_id)

    if (existing) {
      existing.downloads.push(download)
    } else {
      // Extract anime title from filename (before _EP)
      const titleMatch = download.filename.match(/^(.+?)_EP\d+/)
      const mediaTitle = titleMatch ? titleMatch[1].replace(/_/g, ' ') : 'Unknown Anime'

      groups.push({
        mediaId: download.media_id,
        mediaTitle,
        downloads: [download],
      })
    }

    return groups
  }, [] as GroupedDownloads[])

  // Sort by most recent download
  groupedDownloads.sort((a, b) => {
    const aLatest = Math.max(...a.downloads.map((d) => d.downloaded_bytes))
    const bLatest = Math.max(...b.downloads.map((d) => d.downloaded_bytes))
    return bLatest - aLatest
  })

  // Group chapter downloads by manga
  const groupedChapterDownloads: GroupedChapterDownloads[] = chapterDownloads.reduce(
    (groups, download) => {
      const existing = groups.find((g) => g.mediaId === download.media_id)

      if (existing) {
        existing.downloads.push(download)
      } else {
        groups.push({
          mediaId: download.media_id,
          mediaTitle: download.media_title,
          downloads: [download],
        })
      }

      return groups
    },
    [] as GroupedChapterDownloads[]
  )

  // Sort manga groups by chapter count (most chapters first)
  groupedChapterDownloads.sort((a, b) => b.downloads.length - a.downloads.length)

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return '0 B'
    const k = 1024
    const sizes = ['B', 'KB', 'MB', 'GB']
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return `${(bytes / Math.pow(k, i)).toFixed(2)} ${sizes[i]}`
  }

  // Stats computation
  const completedCount =
    downloads.filter((d) => d.status === 'completed').length +
    chapterDownloads.filter((d) => d.status === 'completed').length
  const activeCount =
    downloads.filter((d) => d.status === 'downloading').length +
    chapterDownloads.filter((d) => d.status === 'downloading').length
  const queuedCount =
    downloads.filter((d) => d.status === 'queued').length +
    chapterDownloads.filter((d) => d.status === 'queued').length
  const pausedCount = downloads.filter((d) => d.status === 'paused').length
  const inProgressCount = activeCount + queuedCount + pausedCount
  const failedCount =
    downloads.filter((d) => d.status === 'failed').length +
    chapterDownloads.filter((d) => d.status === 'failed').length
  const totalCount = downloads.length + chapterDownloads.length
  const seriesCount = groupedDownloads.length + groupedChapterDownloads.length

  // Status-based filtering
  const statusFilter = (status: string): boolean => {
    if (activeTab === 'all') return true
    if (activeTab === 'completed') return status === 'completed'
    if (activeTab === 'in_progress') return ['downloading', 'paused', 'queued'].includes(status)
    if (activeTab === 'failed') return status === 'failed'
    return true
  }

  // Phone (mock): in-flight and failed anime rows sit in flat "Active"/"Failed" sections;
  // show groups hold only finished episodes.
  const mobileAnime = mobile && mediaType === 'anime'
  const flatActive = mobileAnime
    ? downloads.filter(
        (d) => ['downloading', 'paused', 'queued'].includes(d.status) && statusFilter(d.status)
      )
    : []
  const flatFailed = mobileAnime
    ? downloads.filter((d) => d.status === 'failed' && statusFilter(d.status))
    : []
  const filteredAnimeGroups = (mobile && mediaType === 'manga' ? [] : groupedDownloads)
    .map((g) => ({
      ...g,
      downloads: g.downloads.filter(
        (d) => statusFilter(d.status) && !(mobileAnime && d.status !== 'completed')
      ),
    }))
    .filter((g) => g.downloads.length > 0)

  const filteredMangaGroups = (mobile && mediaType === 'anime' ? [] : groupedChapterDownloads)
    .map((g) => ({ ...g, downloads: g.downloads.filter((d) => statusFilter(d.status)) }))
    .filter((g) => g.downloads.length > 0)

  const extractQuality = (filename: string) => {
    const match = filename.match(/_(\d+p)\./)
    return match ? match[1] : null
  }

  // Compute per-type storage for segmented bar
  const animeBytes = downloads.reduce(
    (sum, d) => sum + Math.max(d.total_bytes, d.downloaded_bytes),
    0
  )
  const mangaBytes = Math.max(0, totalStorage - animeBytes)

  return (
    <div className={mobile ? 'px-4 pt-2 pb-24' : 'px-4 sm:px-6 py-5'}>
      {/* Shimmer animation for active progress bars */}
      <style>{`
        @keyframes shimmer-progress {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(100%); }
        }
      `}</style>

      {/* Page Header */}
      <div className={mobile ? 'hidden' : 'mb-5'}>
        <h1 className="font-display font-bold text-[3.25rem] leading-none text-ink">Downloads</h1>
        <p className="mt-1.5 font-display italic text-[0.9375rem] text-ink-2">
          Manage your downloaded episodes and chapters
        </p>
      </div>

      {mobile && (
        <Segmented
          className="mb-3"
          value={mediaType}
          onChange={setMediaType}
          options={[
            {
              id: 'anime',
              label: (
                <>
                  <Tv size={14} />
                  Anime
                </>
              ),
            },
            {
              id: 'manga',
              label: (
                <>
                  <BookOpen size={14} />
                  Manga
                </>
              ),
            },
          ]}
        />
      )}

      {/* Storage Overview */}
      {totalStorage > 0 && (
        <div className={`border-t-2 border-rule-strong pt-3 pb-3 ${mobile ? 'mb-1' : ''}`}>
          <div className="flex items-baseline justify-between mb-2.5">
            <div className="font-mono text-[0.95rem] font-semibold">
              {formatBytes(totalStorage)}{' '}
              <span className="text-[var(--color-text-muted)] font-normal text-[0.85rem]">
                used
              </span>
              {mobile && freeStorage > 0 && (
                <span className="float-right text-[var(--color-text-muted)] font-normal text-[0.85rem]">
                  {formatBytes(freeStorage)} free
                </span>
              )}
            </div>
          </div>
          <div className="w-full h-1.5 bg-rule-strong overflow-hidden flex">
            {animeBytes > 0 && (
              <div
                className="h-full bg-cobalt"
                style={{
                  width: `${(animeBytes / totalStorage) * 100}%`,
                  transition: 'width 0.4s ease',
                }}
                title={`Anime: ${formatBytes(animeBytes)}`}
              />
            )}
            {mangaBytes > 0 && (
              <div
                className="h-full bg-ink-3"
                style={{
                  width: `${(mangaBytes / totalStorage) * 100}%`,
                  transition: 'width 0.4s ease',
                }}
                title={`Manga: ${formatBytes(mangaBytes)}`}
              />
            )}
          </div>
          <div className="flex items-center gap-4 mt-2.5">
            <div className="flex items-center gap-1.5 text-xs text-[var(--color-text-muted)]">
              <div className="w-2 h-2 bg-cobalt flex-shrink-0" />
              Anime ({formatBytes(animeBytes)})
            </div>
            {mangaBytes > 0 && (
              <div className="flex items-center gap-1.5 text-xs text-[var(--color-text-muted)]">
                <div className="w-2 h-2 bg-ink-3 flex-shrink-0" />
                Manga ({formatBytes(mangaBytes)})
              </div>
            )}
          </div>
        </div>
      )}

      {/* Stats Bar */}
      <div
        className={`${mobile ? 'hidden' : 'flex'} items-baseline gap-x-4 gap-y-2 flex-wrap py-3 border-y border-rule mb-4`}
      >
        <div className="flex items-center gap-1.5">
          <span className="font-display text-[1.25rem] font-bold leading-none">{totalCount}</span>
          <span className="text-[0.7rem] text-[var(--color-text-muted)]">Total</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="font-display text-[1.25rem] font-bold leading-none">
            {completedCount}
          </span>
          <span className="text-[0.7rem] text-[var(--color-text-muted)]">Completed</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="font-display text-[1.25rem] font-bold leading-none">{activeCount}</span>
          <span className="text-[0.7rem] text-[var(--color-text-muted)]">Active</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="font-display text-[1.25rem] font-bold leading-none">{queuedCount}</span>
          <span className="text-[0.7rem] text-[var(--color-text-muted)]">Queued</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="font-display text-[1.25rem] font-bold leading-none">{pausedCount}</span>
          <span className="text-[0.7rem] text-[var(--color-text-muted)]">Paused</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="font-display text-[1.25rem] font-bold leading-none">{failedCount}</span>
          <span className="text-[0.7rem] text-[var(--color-text-muted)]">Failed</span>
        </div>
        <div className="flex-1" />
        <div className="flex items-center gap-1.5">
          <span className="font-display text-[1.25rem] font-bold leading-none">{seriesCount}</span>
          <span className="text-[0.7rem] text-[var(--color-text-muted)]">Series</span>
        </div>
      </div>

      {/* Controls: Tabs + Actions */}
      <div className="flex items-center justify-between flex-wrap gap-3 mb-5 max-sm:flex-col max-sm:items-stretch">
        <div className="flex items-center gap-1 max-sm:overflow-x-auto max-sm:-mx-4 max-sm:px-4 scrollbar-hide">
          {(['all', 'completed', 'in_progress', 'failed'] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`px-2.5 py-2 max-sm:min-h-[44px] max-sm:whitespace-nowrap border-b-2 text-sm font-semibold transition-colors ${
                activeTab === tab
                  ? 'border-cobalt text-ink'
                  : 'border-transparent text-ink-2 hover:text-ink'
              }`}
            >
              {tab === 'all'
                ? 'All'
                : tab === 'completed'
                  ? 'Completed'
                  : tab === 'in_progress'
                    ? 'In Progress'
                    : 'Failed'}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 max-sm:flex-wrap max-sm:[&>button]:min-h-[44px] max-sm:[&>button]:flex-1 max-sm:[&>button]:justify-center max-sm:[&>button]:whitespace-nowrap">
          {completedCount > 0 && (
            <button
              onClick={handleClearCompleted}
              className="flex items-center gap-2 px-3 py-1.5 min-h-[36px] border border-rule-strong hover:bg-hover rounded-[var(--radius-sm)] transition-colors text-sm font-semibold"
            >
              <Trash2 size={14} /> Clear completed
            </button>
          )}
          {!mobile && (
            <button
              onClick={handleOpenFolder}
              className="flex items-center gap-2 px-3 py-1.5 min-h-[36px] border border-rule-strong hover:bg-hover rounded-[var(--radius-sm)] transition-colors text-sm font-semibold"
            >
              <Folder size={14} /> Open folder
            </button>
          )}
          {failedCount > 0 && (
            <button
              onClick={handleClearFailed}
              className="flex items-center gap-2 px-3 py-1.5 min-h-[36px] border border-rule-strong hover:bg-hover rounded-[var(--radius-sm)] transition-colors text-sm font-semibold text-flag !border-flag"
            >
              <Trash2 size={14} /> Clear failed
            </button>
          )}
          {activeCount > 0 && (
            <button
              onClick={handlePauseAll}
              className="flex items-center gap-2 px-3 py-1.5 min-h-[36px] border border-rule-strong hover:bg-hover rounded-[var(--radius-sm)] transition-colors text-sm font-semibold"
            >
              <Pause size={14} /> Pause All
            </button>
          )}
          {pausedCount > 0 && (
            <button
              onClick={handleResumeAll}
              className="flex items-center gap-2 px-3 py-1.5 min-h-[36px] border border-rule-strong hover:bg-hover rounded-[var(--radius-sm)] transition-colors text-sm font-semibold"
            >
              <Play size={14} /> Resume All
            </button>
          )}
        </div>
      </div>

      {/* Download Groups */}
      {loading && totalCount === 0 ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="w-8 h-8 animate-spin text-cobalt" />
        </div>
      ) : totalCount === 0 ? (
        <div className="text-center py-16">
          <Download className="w-16 h-16 mx-auto mb-4 text-[var(--color-text-muted)]" />
          <p className="font-display text-2xl font-bold mb-2">No Downloads Yet</p>
          <p className="text-ink-2">Downloaded episodes and chapters will appear here</p>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Phone: flat Active / Failed sections (mock) */}
          {(
            [
              [
                'Active',
                flatActive,
                `${activeCount} downloading · ${queuedCount} queued · ${pausedCount} paused`,
              ],
              ['Failed', flatFailed, `${flatFailed.length} failed`],
            ] as const
          ).map(
            ([label, items, sub]) =>
              items.length > 0 && (
                <div key={label} className="overflow-hidden">
                  <div className="px-1 py-3 border-t-2 border-rule-strong">
                    <b className="block text-[0.95rem]">{label}</b>
                    <small className="text-[0.8rem] text-[var(--color-text-muted)]">{sub}</small>
                  </div>
                  {items.map((download) => (
                    <DownloadItem
                      key={download.id}
                      download={download}
                      onCancel={handleCancel}
                      onDelete={handleDelete}
                      onPause={handlePause}
                      onResume={handleResume}
                      onRetry={handleRetry}
                      onMenu={setMenu}
                      onPlay={handlePlayEpisode}
                      extractQuality={extractQuality}
                      formatBytes={formatBytes}
                    />
                  ))}
                </div>
              )
          )}

          {/* Anime groups */}
          {filteredAnimeGroups.map((group) => {
            const isCollapsed = collapsedGroups.has(group.mediaId)
            const groupTotalSize = group.downloads.reduce((sum, d) => sum + displayTotalBytes(d), 0)
            const groupTotalEstimated = group.downloads.some((d) => d.display_total_estimated)
            const downloadingCount = group.downloads.filter(
              (d) => d.status === 'downloading'
            ).length
            const grpFailedCount = group.downloads.filter((d) => d.status === 'failed').length
            const hasFailed = grpFailedCount > 0

            return (
              <div
                key={group.mediaId}
                className={`group/grp border-t-2 overflow-hidden ${hasFailed ? 'border-flag' : 'border-rule-strong'}`}
              >
                {/* Group Header */}
                <div className="w-full flex items-center gap-3.5 px-1 sm:px-2 py-3 hover:bg-hover transition-colors cursor-pointer select-none">
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.mediaId)}
                    aria-expanded={!isCollapsed}
                    className="min-w-0 flex-1 flex items-center gap-3.5 text-left bg-transparent border-0 p-0 text-inherit"
                  >
                    <div className="w-12 h-16 bg-raised flex-shrink-0 flex items-center justify-center overflow-hidden">
                      {coverUrls[group.mediaId] ? (
                        <img
                          src={coverUrls[group.mediaId]}
                          alt=""
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Tv size={20} className="text-[var(--color-text-muted)]" />
                      )}
                    </div>
                    <div className="flex-1 text-left min-w-0">
                      <div className="font-display text-[1.25rem] font-bold leading-tight truncate">
                        {group.mediaTitle}
                      </div>
                      <div className="flex items-center gap-2 text-[0.8rem] text-[var(--color-text-muted)] mt-0.5 flex-wrap">
                        <span>
                          {groupTotalEstimated ? '~' : ''}
                          {formatBytes(groupTotalSize)}
                        </span>
                        <span aria-hidden className="text-ink-3">
                          ·
                        </span>
                        <span>
                          {group.downloads.length} episode{group.downloads.length !== 1 ? 's' : ''}
                        </span>
                        {downloadingCount > 0 && (
                          <>
                            <span aria-hidden className="text-ink-3">
                              ·
                            </span>
                            <span className="inline-flex items-center gap-1 text-[var(--color-accent-light)] text-[0.75rem] font-semibold">
                              <Loader2 size={10} className="animate-spin" />
                              {downloadingCount} downloading
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    {hasFailed && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[0.65rem] font-semibold text-flag border border-flag flex-shrink-0">
                        {grpFailedCount} failed
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleDeleteAnime(group.mediaId, group.mediaTitle)
                    }}
                    className="w-7 h-7 max-sm:w-11 max-sm:h-11 rounded-[var(--radius-md)] border border-transparent text-[var(--color-text-dim)] max-sm:opacity-100 opacity-0 group-hover/grp:opacity-100 hover:bg-flag/15 hover:text-flag hover:border-flag/40 flex items-center justify-center transition-all flex-shrink-0"
                    title="Delete all episodes"
                  >
                    <Trash2 size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.mediaId)}
                    className={`w-7 h-7 max-sm:w-11 max-sm:h-11 flex items-center justify-center text-[var(--color-text-muted)] flex-shrink-0 transition-transform duration-250 ${isCollapsed ? '-rotate-90' : ''}`}
                    aria-label={
                      isCollapsed ? `Expand ${group.mediaTitle}` : `Collapse ${group.mediaTitle}`
                    }
                  >
                    <ChevronDown size={18} />
                  </button>
                </div>

                {/* Episodes */}
                <div
                  className={`overflow-hidden transition-all duration-[350ms] ease-[cubic-bezier(0.4,0,0.2,1)] ${
                    isCollapsed ? 'max-h-0 opacity-0' : 'max-h-[3000px] opacity-100'
                  }`}
                >
                  {group.downloads
                    .sort((a, b) => a.episode_number - b.episode_number)
                    .map((download) => (
                      <DownloadItem
                        key={download.id}
                        download={download}
                        onCancel={handleCancel}
                        onDelete={handleDelete}
                        onPause={handlePause}
                        onResume={handleResume}
                        onRetry={handleRetry}
                        onMenu={setMenu}
                        onPlay={handlePlayEpisode}
                        extractQuality={extractQuality}
                        formatBytes={formatBytes}
                      />
                    ))}
                </div>
              </div>
            )
          })}

          {/* Manga groups */}
          {filteredMangaGroups.map((group) => {
            const isCollapsed = collapsedGroups.has(group.mediaId)
            const grpFailedCount = group.downloads.filter((d) => d.status === 'failed').length
            const hasFailed = grpFailedCount > 0

            return (
              <div
                key={group.mediaId}
                className={`group/grp border-t-2 overflow-hidden ${hasFailed ? 'border-flag' : 'border-rule-strong'}`}
              >
                {/* Group Header */}
                <div className="w-full flex items-center gap-3.5 px-1 sm:px-2 py-3 hover:bg-hover transition-colors cursor-pointer select-none">
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.mediaId)}
                    aria-expanded={!isCollapsed}
                    className="min-w-0 flex-1 flex items-center gap-3.5 text-left bg-transparent border-0 p-0 text-inherit"
                  >
                    <div className="w-12 h-16 bg-raised flex-shrink-0 flex items-center justify-center overflow-hidden">
                      {coverUrls[group.mediaId] ? (
                        <img
                          src={coverUrls[group.mediaId]}
                          alt=""
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <BookOpen size={20} className="text-[var(--color-text-muted)]" />
                      )}
                    </div>
                    <div className="flex-1 text-left min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[0.95rem] font-semibold truncate">
                          {group.mediaTitle}
                        </span>
                        <span className="inline-flex px-1.5 py-0.5 text-[0.6rem] font-bold uppercase tracking-wider text-ink-2 border border-rule-strong font-mono flex-shrink-0">
                          MANGA
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[0.8rem] text-[var(--color-text-muted)] mt-0.5">
                        <span>
                          {group.downloads.length} chapter{group.downloads.length !== 1 ? 's' : ''}
                        </span>
                      </div>
                    </div>
                    {hasFailed && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[0.65rem] font-semibold text-flag border border-flag flex-shrink-0">
                        {grpFailedCount} failed
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleDeleteManga(group.mediaId, group.mediaTitle)
                    }}
                    className="w-7 h-7 max-sm:w-11 max-sm:h-11 rounded-[var(--radius-md)] border border-transparent text-[var(--color-text-dim)] max-sm:opacity-100 opacity-0 group-hover/grp:opacity-100 hover:bg-flag/15 hover:text-flag hover:border-flag/40 flex items-center justify-center transition-all flex-shrink-0"
                    title="Delete all chapters"
                  >
                    <Trash2 size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.mediaId)}
                    className={`w-7 h-7 max-sm:w-11 max-sm:h-11 flex items-center justify-center text-[var(--color-text-muted)] flex-shrink-0 transition-transform duration-250 ${isCollapsed ? '-rotate-90' : ''}`}
                    aria-label={
                      isCollapsed ? `Expand ${group.mediaTitle}` : `Collapse ${group.mediaTitle}`
                    }
                  >
                    <ChevronDown size={18} />
                  </button>
                </div>

                {/* Chapters */}
                <div
                  className={`overflow-hidden transition-all duration-[350ms] ease-[cubic-bezier(0.4,0,0.2,1)] ${
                    isCollapsed ? 'max-h-0 opacity-0' : 'max-h-[3000px] opacity-100'
                  }`}
                >
                  {group.downloads
                    .sort((a, b) => a.chapter_number - b.chapter_number)
                    .map((download) => (
                      <ChapterDownloadItem
                        key={download.id}
                        download={download}
                        onCancel={handleCancelChapter}
                        onDelete={handleDeleteChapter}
                      />
                    ))}
                </div>
              </div>
            )
          })}

          {filteredAnimeGroups.length === 0 &&
            filteredMangaGroups.length === 0 &&
            flatActive.length === 0 &&
            flatFailed.length === 0 && (
              <div className="text-center py-12 text-[var(--color-text-muted)]">
                {activeTab === 'completed' && completedCount === 0
                  ? 'Nothing finished yet. Completed downloads will show up here.'
                  : activeTab === 'in_progress' && inProgressCount === 0
                    ? 'No active, queued, or paused downloads right now.'
                    : activeTab === 'failed' && failedCount === 0
                      ? 'No failed downloads. Nice.'
                      : 'No downloads match the selected filter.'}
              </div>
            )}
        </div>
      )}

      <BottomSheet isOpen={menu === 'app'} onClose={() => setMenu(null)} title="Downloads">
        <SheetOption
          icon={<Pause size={18} />}
          onClick={() => {
            setMenu(null)
            handlePauseAll()
          }}
        >
          Pause All
        </SheetOption>
        <SheetOption
          icon={<Play size={18} />}
          onClick={() => {
            setMenu(null)
            handleResumeAll()
          }}
        >
          Resume All
        </SheetOption>
        <SheetOption
          icon={<Trash2 size={18} />}
          onClick={() => {
            setMenu(null)
            handleClearCompleted()
          }}
        >
          Clear completed
        </SheetOption>
        <SheetOption
          icon={<Trash2 size={18} />}
          onClick={() => {
            setMenu(null)
            handleClearFailed()
          }}
        >
          Clear failed
        </SheetOption>
      </BottomSheet>
      <BottomSheet
        isOpen={!!menu && menu !== 'app'}
        onClose={() => setMenu(null)}
        title={menu && menu !== 'app' ? `Episode ${menu.episode_number}` : ''}
      >
        {menu && menu !== 'app' && (
          <>
            {menu.status === 'completed' && (
              <SheetOption
                icon={<Play size={18} />}
                onClick={() => {
                  handlePlayEpisode(menu.media_id, menu.episode_id)
                  setMenu(null)
                }}
              >
                Play
              </SheetOption>
            )}
            {menu.status === 'failed' && (
              <SheetOption
                icon={<RefreshCw size={18} />}
                onClick={() => {
                  handleRetry(menu.id)
                  setMenu(null)
                }}
              >
                Retry
              </SheetOption>
            )}
            <SheetOption
              destructive
              icon={<Trash2 size={18} />}
              onClick={() => {
                handleDelete(menu.id, menu.filename)
                setMenu(null)
              }}
            >
              Delete download
            </SheetOption>
          </>
        )}
      </BottomSheet>

      <ConfirmSheet
        isOpen={!!confirmReq}
        onClose={() => {
          confirmReq?.resolve(false)
          setConfirmReq(null)
        }}
        title="Are you sure?"
        text={confirmReq?.message}
        confirmLabel="Confirm"
        onConfirm={() => {
          confirmReq?.resolve(true)
          setConfirmReq(null)
        }}
      />
    </div>
  )
}

/**
 * Modal shell for desktop — wraps DownloadPageContent with backdrop, fixed positioning,
 * close button, and Escape key handler. Not rendered on mobile (TopNav navigates to /downloads instead).
 */
export function DownloadManager({ isOpen, onClose }: DownloadManagerProps) {
  // Handle Escape key to close modal
  useEffect(() => {
    if (!isOpen) return

    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }
    }

    // Use capture phase to intercept before other handlers
    document.addEventListener('keydown', handleEscape, true)
    return () => document.removeEventListener('keydown', handleEscape, true)
  }, [isOpen, onClose])

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 overflow-y-auto animate-in fade-in duration-300">
      {/* Backdrop */}
      <div className="fixed inset-0 bg-black/90" onClick={onClose} />

      {/* Modal Content */}
      <div
        className="relative bg-[var(--color-bg-primary)] rounded-xl max-w-4xl w-full shadow-2xl animate-in slide-in-from-bottom-4 duration-500 border border-ink/5 max-h-[85vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close button (modal only) */}
        <button
          onClick={onClose}
          className="absolute top-3 right-3 sm:top-6 sm:right-6 z-10 w-8 h-8 sm:w-10 sm:h-10 rounded-[var(--radius-sm)] hover:bg-hover flex items-center justify-center transition-colors"
        >
          <X size={20} className="sm:w-6 sm:h-6" />
        </button>

        <DownloadPageContent onNavigateAway={onClose} />
      </div>
    </div>
  )
}

// Episode download row — matches mock's inline layout with quality badge + progress bar
function DownloadItem({
  download,
  onCancel,
  onDelete,
  onPause,
  onResume,
  onRetry,
  onMenu,
  onPlay,
  extractQuality,
  formatBytes,
}: {
  download: DisplayDownloadProgress
  onCancel: (id: string) => void
  onDelete: (id: string, filename: string) => void
  onPause: (id: string) => void
  onResume: (id: string) => void
  onRetry: (id: string) => void
  onMenu: (d: DisplayDownloadProgress) => void
  onPlay: (mediaId: string, episodeId: string) => void
  extractQuality: (filename: string) => string | null
  formatBytes: (bytes: number) => string
}) {
  const formatEta = (dl: DownloadProgress): string | null => {
    const totalBytes = displayTotalBytes(dl)
    if (dl.speed <= 0 || totalBytes <= dl.downloaded_bytes) return null
    const remaining = totalBytes - dl.downloaded_bytes
    const secs = Math.ceil(remaining / dl.speed)
    if (secs < 60) return `~${secs}s remaining`
    if (secs < 3600) return `~${Math.ceil(secs / 60)} min remaining`
    const h = Math.floor(secs / 3600)
    const m = Math.ceil((secs % 3600) / 60)
    return `~${h}h ${m}m remaining`
  }

  const mobile = isMobile()
  const swipe = useSwipeLeft(() => onDelete(download.id, download.filename))
  const quality = extractQuality(download.filename)
  const isFailed = download.status === 'failed'
  const totalBytes = displayTotalBytes(download)
  const hasKnownTotal = totalBytes > download.downloaded_bytes || download.status === 'completed'
  const totalPrefix = download.display_total_estimated ? '~' : ''
  const speedText = download.speed > 0 ? `${formatBytes(download.speed)}/s` : null
  const etaText = formatEta(download)

  return (
    <div
      {...swipe.handlers}
      style={
        mobile
          ? {
              touchAction: 'pan-y',
              transform: `translateX(${swipe.dx}px)`,
              transition: swipe.dx ? 'none' : 'transform 0.2s',
            }
          : undefined
      }
      className={`group flex items-center gap-3.5 py-3 px-4 sm:px-[18px] pl-1 sm:pl-[74px] border-t border-rule transition-colors hover:bg-hover relative ${isFailed ? 'bg-flag/[0.06]' : ''}`}
    >
      {/* Episode label */}
      <span className="font-mono text-[0.8rem] font-semibold text-[var(--color-text-secondary)] min-w-[64px] flex-shrink-0">
        Episode {download.episode_number}
      </span>

      {/* Info: quality badge + size + status */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          {/* Quality badge */}
          {quality && (
            <span
              className={`inline-flex px-[7px] py-[2px] rounded-[var(--radius-sm)] font-mono text-[0.6rem] font-semibold border ${
                quality === '720p'
                  ? 'bg-transparent text-gold border-gold'
                  : 'bg-[var(--color-current)] text-[var(--color-accent-light)] border-[var(--color-rule-strong)]'
              }`}
            >
              {quality}
            </span>
          )}

          {/* Size */}
          {totalBytes > 0 && (
            <span className="text-[0.8rem] text-[var(--color-text-muted)]">
              {totalPrefix}
              {formatBytes(totalBytes)}
            </span>
          )}

          {/* Status badge */}
          {download.status === 'completed' && (
            <span className="inline-flex items-center gap-1 text-[0.75rem] font-semibold text-ink-2">
              <CheckCircle size={12} /> Completed
            </span>
          )}
          {download.status === 'downloading' && (
            <span className="inline-flex items-center gap-1 text-[0.75rem] font-semibold text-[var(--color-accent-light)]">
              <Loader2 size={10} className="animate-spin" />
              {download.percentage.toFixed(0)}%
            </span>
          )}
          {download.status === 'paused' && (
            <span className="inline-flex items-center gap-1 text-[0.75rem] font-semibold text-gold">
              <Pause size={10} /> Paused
            </span>
          )}
          {download.status === 'failed' && (
            <span className="inline-flex items-center gap-1 text-[0.75rem] font-semibold text-flag">
              <X size={10} /> Failed
            </span>
          )}
          {download.status === 'queued' && (
            <span className="text-[0.75rem] font-semibold text-[var(--color-text-muted)]">
              Queued
            </span>
          )}
        </div>

        {/* Progress bar for downloading/paused */}
        {(download.status === 'downloading' || download.status === 'paused') && (
          <div className="mt-1.5">
            <div className="w-full h-1 bg-rule-strong overflow-hidden relative">
              <div
                className="h-full transition-[width] duration-300 relative overflow-hidden"
                style={{
                  width: `${download.percentage}%`,
                  background:
                    download.status === 'paused'
                      ? 'var(--color-gold, #f5c518)'
                      : 'var(--color-cobalt)',
                  boxShadow:
                    download.status === 'downloading'
                      ? 'none'
                      : download.status === 'paused'
                        ? '0 0 8px rgba(245,197,24,0.3)'
                        : 'none',
                }}
              >
                {download.status === 'downloading' && (
                  <div
                    className="absolute inset-0"
                    style={{
                      background:
                        'linear-gradient(90deg, transparent, rgba(255,255,255,0.3), transparent)',
                      animation: 'shimmer-progress 1.5s ease-in-out infinite',
                    }}
                  />
                )}
              </div>
            </div>
            <div className="font-mono text-[0.68rem] text-[var(--color-text-muted)] mt-0.5">
              {formatBytes(download.downloaded_bytes)}
              {hasKnownTotal && ` / ${totalPrefix}${formatBytes(totalBytes)}`}
              {speedText && <span className="ml-2">{speedText}</span>}
              {etaText && <span className="ml-2">{etaText}</span>}
            </div>
          </div>
        )}

        {/* Failed progress bar */}
        {download.status === 'failed' && download.percentage > 0 && (
          <div className="mt-1.5 w-full h-1 bg-rule-strong overflow-hidden">
            <div className="h-full bg-flag" style={{ width: `${download.percentage}%` }} />
          </div>
        )}
      </div>

      {/* Action buttons */}
      <div className="flex items-center gap-1.5 flex-shrink-0">
        {download.status === 'downloading' && (
          <>
            <button
              onClick={() => onPause(download.id)}
              className="w-7 h-7 max-sm:w-11 max-sm:h-11 rounded-[var(--radius-sm)] border border-rule-strong text-[var(--color-text-secondary)] hover:text-ink hover:bg-ink/10 flex items-center justify-center transition-all"
              title="Pause"
            >
              <Pause size={13} />
            </button>
            <button
              onClick={() => onCancel(download.id)}
              className="w-7 h-7 max-sm:w-11 max-sm:h-11 rounded-[var(--radius-sm)] border border-rule-strong text-[var(--color-text-secondary)] hover:text-ink hover:bg-ink/10 flex items-center justify-center transition-all"
              title="Cancel"
            >
              <X size={13} />
            </button>
          </>
        )}
        {download.status === 'paused' && (
          <>
            <button
              onClick={() => onResume(download.id)}
              className="w-7 h-7 max-sm:w-11 max-sm:h-11 rounded-[var(--radius-sm)] border border-rule-strong text-ink-2 hover:bg-cobalt/10 flex items-center justify-center transition-all"
              title="Resume"
            >
              <Play size={13} />
            </button>
            <button
              onClick={() => onDelete(download.id, download.filename)}
              className="w-7 h-7 max-sm:w-11 max-sm:h-11 rounded-[var(--radius-sm)] border border-rule-strong text-[var(--color-text-secondary)] hover:bg-flag/15 hover:text-flag hover:border-flag/40 flex items-center justify-center transition-all"
              title="Delete"
            >
              <Trash2 size={13} />
            </button>
          </>
        )}
        {download.status === 'failed' && (
          <>
            <button
              onClick={() => onRetry(download.id)}
              className="inline-flex items-center gap-1 px-2.5 py-[3px] max-sm:min-h-[44px] max-sm:px-4 rounded-[var(--radius-sm)] text-[0.7rem] font-semibold bg-flag/10 text-flag border border-flag/40 hover:bg-flag/[0.22] hover:border-flag/40 transition-all cursor-pointer"
              title="Retry"
            >
              Retry
            </button>
            <button
              onClick={() => onDelete(download.id, download.filename)}
              className="w-7 h-7 max-sm:w-11 max-sm:h-11 rounded-[var(--radius-sm)] border border-rule-strong text-[var(--color-text-secondary)] hover:bg-flag/15 hover:text-flag hover:border-flag/40 flex items-center justify-center transition-all"
              title="Delete"
            >
              <Trash2 size={13} />
            </button>
          </>
        )}
        {download.status === 'queued' && (
          <button
            onClick={() => onDelete(download.id, download.filename)}
            className="w-7 h-7 max-sm:w-11 max-sm:h-11 rounded-[var(--radius-sm)] border border-rule-strong text-[var(--color-text-secondary)] hover:bg-flag/15 hover:text-flag hover:border-flag/40 flex items-center justify-center transition-all"
            title="Delete"
          >
            <Trash2 size={13} />
          </button>
        )}
        {download.status === 'completed' && (
          <>
            <button
              onClick={() => onPlay(download.media_id, download.episode_id)}
              className="w-7 h-7 max-sm:w-11 max-sm:h-11 rounded-[var(--radius-md)] border border-transparent text-[var(--color-text-dim)] max-sm:opacity-100 opacity-0 group-hover:opacity-100 hover:bg-cobalt/15 hover:text-ink-2 hover:border-[var(--color-rule-strong)] flex items-center justify-center transition-all"
              title="Play"
            >
              <Play size={13} />
            </button>
            {mobile ? (
              <button
                onClick={() => onMenu(download)}
                className="w-11 h-11 rounded-[var(--radius-md)] text-[var(--color-text-secondary)] flex items-center justify-center"
                aria-label="More actions"
              >
                <EllipsisVertical size={18} />
              </button>
            ) : (
              <button
                onClick={() => onDelete(download.id, download.filename)}
                className="w-7 h-7 rounded-[var(--radius-md)] border border-transparent text-[var(--color-text-dim)] opacity-0 group-hover:opacity-100 hover:bg-flag/15 hover:text-flag hover:border-flag/40 flex items-center justify-center transition-all"
                title="Delete"
              >
                <Trash2 size={13} />
              </button>
            )}
          </>
        )}
        {download.status === 'cancelled' && (
          <button
            onClick={() => onDelete(download.id, download.filename)}
            className="w-7 h-7 max-sm:w-11 max-sm:h-11 rounded-[var(--radius-md)] border border-transparent text-[var(--color-text-dim)] hover:bg-flag/15 hover:text-flag flex items-center justify-center transition-all"
            title="Remove"
          >
            <X size={13} />
          </button>
        )}
      </div>
    </div>
  )
}

/** Horizontal-dominant left swipe (touch-action: pan-y keeps vertical scroll). Fires on release past 80px. */
function useSwipeLeft(onSwipe: () => void) {
  const [dx, setDx] = useState(0)
  const start = useRef<{ x: number; y: number; on: boolean } | null>(null)
  return {
    dx,
    handlers: {
      onPointerDown: (e: React.PointerEvent) => {
        start.current = { x: e.clientX, y: e.clientY, on: false }
      },
      onPointerMove: (e: React.PointerEvent) => {
        const s = start.current
        if (!s) return
        const mx = e.clientX - s.x
        if (!s.on && Math.abs(mx) > 10 && Math.abs(mx) > Math.abs(e.clientY - s.y) * 1.5)
          s.on = true
        if (s.on) setDx(Math.max(-120, Math.min(0, mx)))
      },
      onPointerUp: () => {
        if (start.current?.on && dx <= -80) onSwipe()
        start.current = null
        setDx(0)
      },
      onPointerCancel: () => {
        start.current = null
        setDx(0)
      },
    },
  }
}

// Chapter download row — matches mock's inline layout for manga chapters
function ChapterDownloadItem({
  download,
  onCancel,
  onDelete,
}: {
  download: ChapterDownloadWithTitle
  onCancel: (mediaId: string, chapterId: string) => void
  onDelete: (mediaId: string, chapterId: string) => void
}) {
  const isFailed = download.status === 'failed'

  return (
    <div
      className={`group flex items-center gap-3.5 py-3 px-4 sm:px-[18px] pl-1 sm:pl-[74px] border-t border-rule transition-colors hover:bg-hover relative ${isFailed ? 'bg-flag/[0.06]' : ''}`}
    >
      {/* Chapter label */}
      <span className="font-mono text-[0.8rem] font-semibold text-[var(--color-text-secondary)] min-w-[64px] flex-shrink-0">
        Ch. {download.chapter_number}
      </span>

      {/* Info */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          {download.total_images > 0 && (
            <span className="text-[0.8rem] text-[var(--color-text-muted)]">
              {download.total_images} images
            </span>
          )}

          {download.status === 'completed' && (
            <span className="inline-flex items-center gap-1 text-[0.75rem] font-semibold text-ink-2">
              <CheckCircle size={12} /> Completed
            </span>
          )}
          {download.status === 'downloading' && (
            <span className="inline-flex items-center gap-1 text-[0.75rem] font-semibold text-[var(--color-accent-light)]">
              <Loader2 size={10} className="animate-spin" />
              {download.downloaded_images}/{download.total_images}
            </span>
          )}
          {download.status === 'failed' && (
            <span className="inline-flex items-center gap-1 text-[0.75rem] font-semibold text-flag">
              <X size={10} /> Failed
            </span>
          )}
          {download.status === 'queued' && (
            <span className="text-[0.75rem] font-semibold text-[var(--color-text-muted)]">
              Queued
            </span>
          )}
        </div>

        {/* Progress bar */}
        {download.status === 'downloading' && (
          <div className="mt-1.5">
            <div className="w-full h-1 bg-rule-strong overflow-hidden relative">
              <div
                className="h-full transition-[width] duration-300 relative overflow-hidden"
                style={{
                  width: `${download.percentage}%`,
                  background: 'var(--color-cobalt)',
                  boxShadow: 'none',
                }}
              >
                <div
                  className="absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(90deg, transparent, rgba(255,255,255,0.3), transparent)',
                    animation: 'shimmer-progress 1.5s ease-in-out infinite',
                  }}
                />
              </div>
            </div>
            <div className="font-mono text-[0.68rem] text-[var(--color-text-muted)] mt-0.5">
              {download.downloaded_images} / {download.total_images} images
            </div>
          </div>
        )}

        {download.status === 'completed' && (
          <div className="mt-1.5 w-full h-1 bg-rule-strong overflow-hidden">
            <div className="h-full w-full bg-ink" />
          </div>
        )}
      </div>

      {/* Action buttons */}
      <div className="flex items-center gap-1.5 flex-shrink-0">
        {(download.status === 'downloading' || download.status === 'queued') && (
          <button
            onClick={() => onCancel(download.media_id, download.chapter_id)}
            className="w-7 h-7 max-sm:w-11 max-sm:h-11 rounded-[var(--radius-sm)] border border-rule-strong text-[var(--color-text-secondary)] hover:text-ink hover:bg-ink/10 flex items-center justify-center transition-all"
            title="Cancel"
          >
            <X size={13} />
          </button>
        )}
        {(download.status === 'completed' || download.status === 'failed') && (
          <button
            onClick={() => onDelete(download.media_id, download.chapter_id)}
            className="w-7 h-7 max-sm:w-11 max-sm:h-11 rounded-[var(--radius-md)] border border-transparent text-[var(--color-text-dim)] max-sm:opacity-100 opacity-0 group-hover:opacity-100 hover:bg-flag/15 hover:text-flag hover:border-flag/40 flex items-center justify-center transition-all"
            title="Delete"
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>
    </div>
  )
}
