/**
 * ContinueReadingSection Component
 *
 * Zine resume list of recently read manga with a thin progress rule.
 */

import { displayTitle } from '@/utils/mediaHelpers'
import { isMobile } from '@/utils/platform'
import { useEffect, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { X, Info } from 'lucide-react'
import { RowHeader, RowSection } from './RowHeader'
import { ResumeRow, ResumeSkeleton } from './ResumeRow'
import {
  getContinueReadingWithDetails,
  removeFromContinueReadingManga,
  type ContinueReadingEntry,
} from '@/utils/tauri-commands'
import { useSettingsStore } from '@/store/settingsStore'
import { filterNsfwContent } from '@/utils/nsfw-filter'
import { MangaDetailModal } from './MangaDetailModal'
import type { SearchResult } from '@/types/extension'
import { notifySuccess, notifyError } from '@/utils/notify'
import {
  loadBundledMangaExtensions,
  resolveMangaExtensionId,
  type MangaExtensionIds,
} from '@/utils/manga-extensions'

interface SelectedManga {
  manga: SearchResult
  extensionId: string
}

export function ContinueReadingSection() {
  const nsfwFilter = useSettingsStore((state) => state.nsfwFilter)
  const [continueReading, setContinueReading] = useState<ContinueReadingEntry[]>([])
  const [extensionIds, setExtensionIds] = useState<Partial<MangaExtensionIds>>({})
  const [loading, setLoading] = useState(true)
  const [selectedManga, setSelectedManga] = useState<SelectedManga | null>(null)
  const navigate = useNavigate()

  useEffect(() => {
    loadBundledMangaExtensions()
      .then(setExtensionIds)
      .catch((error) => {
        console.error('Failed to load manga extensions:', error)
      })
  }, [])

  useEffect(() => {
    const loadContinueReading = async () => {
      try {
        const results = await getContinueReadingWithDetails(20)
        // Filter out NSFW content using genres and title keywords
        const filtered = filterNsfwContent(
          results,
          (entry) => entry.media.genres,
          nsfwFilter,
          (entry) => `${entry.media.title || ''} ${entry.media.description || ''}`
        )
        setContinueReading(filtered)
      } catch (error) {
        console.error('Failed to load continue reading:', error)
      } finally {
        setLoading(false)
      }
    }

    loadContinueReading()
  }, [nsfwFilter])

  const handleContinueReading = (entry: ContinueReadingEntry) => {
    const isJikanEntry = entry.media.extension_id === 'jikan'
    const effectiveExtensionId = resolveMangaExtensionId(entry.media.extension_id, extensionIds)

    if (!effectiveExtensionId) {
      notifyError('Source unavailable', 'The manga source is still loading. Try again in a moment.')
      return
    }

    navigate({
      to: '/read',
      search: {
        extensionId: effectiveExtensionId,
        mangaId: entry.media.id,
        chapterId: entry.chapter_id,
        ...(isJikanEntry ? { malId: entry.media.id } : {}),
      },
    })
  }

  const handleRemove = async (
    e: React.MouseEvent,
    mediaId: string,
    title: string,
    coverUrl?: string
  ) => {
    e.stopPropagation() // Prevent card click
    try {
      await removeFromContinueReadingManga(mediaId)
      setContinueReading((prev) => prev.filter((entry) => entry.media.id !== mediaId))
      notifySuccess('Removed', `Removed "${title}" from Continue Reading`, {
        metadata: coverUrl
          ? {
              media_id: mediaId,
              thumbnail: coverUrl,
              image: coverUrl,
            }
          : {
              media_id: mediaId,
            },
      })
    } catch (error) {
      console.error('Failed to remove from continue reading:', error)
      notifyError('Remove Failed', 'Failed to remove from Continue Reading')
    }
  }

  if (loading) {
    return (
      <RowSection>
        <RowHeader title="Continue Reading" />
        <ResumeSkeleton />
      </RowSection>
    )
  }

  if (continueReading.length === 0) {
    return null // Don't show section if no continue reading items
  }

  const iconBtn = 'w-11 h-11 grid place-items-center text-ink hover:bg-hover rounded-full'

  return (
    <RowSection>
      <RowHeader title="Continue Reading" moreHref={isMobile() ? '/history' : '/library'} />

      <div className="grid grid-cols-1 md:grid-cols-2 md:gap-x-10">
        {continueReading.slice(0, 8).map((entry) => {
          const media: SearchResult = {
            id: entry.media.id,
            title: entry.media.title,
            cover_url: entry.media.cover_url,
            description: entry.media.description,
            rating: entry.media.rating,
            year: entry.media.year,
            status: entry.media.status,
          }
          const progressPercent = entry.total_pages
            ? (entry.current_page / entry.total_pages) * 100
            : 0
          const detail = entry.completed
            ? `Next: Chapter ${entry.chapter_number + 1}`
            : `Chapter ${entry.chapter_number}${entry.total_pages ? ` · page ${entry.current_page} of ${entry.total_pages}` : ''}`

          return (
            <ResumeRow
              key={entry.media.id}
              cover={media.cover_url}
              title={displayTitle(media)}
              detail={detail}
              progress={!entry.completed && entry.total_pages ? progressPercent : undefined}
              resumeLabel={`Resume ${displayTitle(media)}, chapter ${entry.chapter_number}`}
              onResume={() => handleContinueReading(entry)}
              actions={
                <>
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      const effectiveExtensionId = resolveMangaExtensionId(
                        entry.media.extension_id,
                        extensionIds
                      )
                      if (!effectiveExtensionId) {
                        notifyError(
                          'Source unavailable',
                          'The manga source is still loading. Try again in a moment.'
                        )
                        return
                      }
                      setSelectedManga({ manga: media, extensionId: effectiveExtensionId })
                    }}
                    aria-label={`Details for ${displayTitle(media)}`}
                    title="View Details"
                    className={iconBtn}
                  >
                    <Info size={18} />
                  </button>
                  <button
                    onClick={(e) =>
                      handleRemove(e, entry.media.id, entry.media.title, entry.media.cover_url)
                    }
                    aria-label={`Remove ${displayTitle(media)} from Continue Reading`}
                    title="Remove from Continue Reading"
                    className={iconBtn}
                  >
                    <X size={18} />
                  </button>
                </>
              }
            />
          )
        })}
      </div>

      {/* Manga Detail Modal */}
      {selectedManga && (
        <MangaDetailModal
          manga={selectedManga.manga}
          extensionId={selectedManga.extensionId}
          onClose={() => setSelectedManga(null)}
        />
      )}
    </RowSection>
  )
}
