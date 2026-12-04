/**
 * ContinueWatchingSection Component
 *
 * Zine resume list of recently watched anime with a thin progress rule,
 * hover View Details / Remove on desktop and a kebab sheet on phones.
 */

import { displayTitle } from '@/utils/mediaHelpers'
import { useEffect, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Play, X, Info, MoreVertical, SkipForward, Check, List } from 'lucide-react'
import { RowHeader, RowSection } from './RowHeader'
import { ResumeRow, ResumeSkeleton } from './ResumeRow'
import { getContinueWatchingWithDetails, removeFromContinueWatching, saveWatchProgress, loadExtension, type ContinueWatchingEntry } from '@/utils/tauri-commands'
import { useSettingsStore } from '@/store/settingsStore'
import { filterNsfwContent } from '@/utils/nsfw-filter'
import { MediaDetailModal } from './MediaDetailModal'
import { ALLANIME_EXTENSION } from '@/extensions/allanime-extension'
import type { SearchResult } from '@/types/extension'
import { notifySuccess, notifyError } from '@/utils/notify'
import { isMobile } from '@/utils/platform'
import { BottomSheet, SheetOption } from '@/components/ui/BottomSheet'

interface ContinueWatchingSectionProps {
  extensionId?: string
}

export function ContinueWatchingSection({ extensionId }: ContinueWatchingSectionProps) {
  const nsfwFilter = useSettingsStore((state) => state.nsfwFilter)
  const [continueWatching, setContinueWatching] = useState<ContinueWatchingEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedMedia, setSelectedMedia] = useState<SearchResult | null>(null)
  const [menuEntry, setMenuEntry] = useState<ContinueWatchingEntry | null>(null)
  const [allanimeExtId, setAllanimeExtId] = useState<string | null>(extensionId || null)
  const navigate = useNavigate()

  useEffect(() => {
    if (!allanimeExtId) {
      loadExtension(ALLANIME_EXTENSION).then(meta => setAllanimeExtId(meta.id)).catch(() => {})
    }
  }, [allanimeExtId])

  useEffect(() => {
    const loadContinueWatching = async () => {
      try {
        const results = await getContinueWatchingWithDetails(20)
        // Filter out NSFW content using genres and title keywords
        const filtered = filterNsfwContent(
          results,
          entry => entry.media.genres,
          nsfwFilter,
          entry => entry.media.title
        )
        setContinueWatching(filtered)
      } catch (error) {
        console.error('Failed to load continue watching:', error)
      } finally {
        setLoading(false)
      }
    }

    loadContinueWatching()
  }, [nsfwFilter])

  const handleContinueWatching = (entry: ContinueWatchingEntry) => {
    // If episode is completed, don't pass episodeId - let watch route find next unwatched
    // Otherwise, resume the specific episode
    navigate({
      to: '/watch',
      search: entry.completed
        ? {
            malId: entry.media.id,
          }
        : {
            malId: entry.media.id,
            episodeId: entry.episode_id,
          },
    })
  }

  const handleRemove = async (e: React.MouseEvent, mediaId: string, title: string) => {
    e.stopPropagation() // Prevent card click
    const entry = continueWatching.find(cw => cw.media.id === mediaId)
    const cover = entry?.media.cover_url
    const meta = {
      metadata: {
        media_id: mediaId,
        ...(cover ? { thumbnail: cover, image: cover } : {}),
      },
    }
    try {
      await removeFromContinueWatching(mediaId)
      setContinueWatching(prev => prev.filter(entry => entry.media.id !== mediaId))
      notifySuccess('Removed', `Removed "${title}" from Continue Watching`, meta)
    } catch (error) {
      console.error('Failed to remove from continue watching:', error)
      notifyError('Remove Failed', 'Failed to remove from Continue Watching', meta)
    }
  }

  const toSearchResult = (entry: ContinueWatchingEntry): SearchResult => ({
    id: entry.media.id,
    title: entry.media.title,
    cover_url: entry.media.cover_url,
    description: entry.media.description,
    rating: entry.media.rating,
    year: entry.media.year,
    status: entry.media.status,
  })

  const playNext = (entry: ContinueWatchingEntry) =>
    navigate({ to: '/watch', search: { malId: entry.media.id } })

  const markWatched = async (entry: ContinueWatchingEntry) => {
    try {
      await saveWatchProgress(entry.media.id, entry.episode_id, entry.episode_number, entry.duration ?? 0, entry.duration ?? undefined, true)
      setContinueWatching(prev => prev.map(e => (e.media.id === entry.media.id ? { ...e, completed: true } : e)))
      notifySuccess('Marked watched', `EP ${entry.episode_number} of "${entry.media.title}"`)
    } catch (error) {
      console.error('Failed to mark watched:', error)
      notifyError('Failed', 'Could not mark as watched')
    }
  }

  if (loading) {
    return (
      <RowSection>
        <RowHeader title="Continue Watching" />
        <ResumeSkeleton />
      </RowSection>
    )
  }

  if (continueWatching.length === 0) {
    return null // Don't show section if no continue watching items
  }

  const mobile = isMobile()

  return (
    <RowSection>
      <RowHeader title="Continue Watching" moreHref={mobile ? '/history' : '/library'} />

      {/* Zine resume list (zine-home.html .cont): two columns of rows with a thin progress rule. */}
      <div className="grid grid-cols-1 md:grid-cols-2 md:gap-x-10">
        {continueWatching.slice(0, 8).map((entry) => {
          const media = toSearchResult(entry)
          const totalEpisodes = entry.media.episode_count
          const progressPercent = entry.duration ? (entry.progress_seconds / entry.duration) * 100 : 0
          const left = entry.duration ? Math.max(0, entry.duration - entry.progress_seconds) : 0
          const leftText = left > 0 ? `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')} left` : null
          const detail = entry.completed
            ? `Next: Episode ${entry.episode_number + 1}`
            : [`Episode ${entry.episode_number}${totalEpisodes ? ` of ${totalEpisodes}` : ''}`, leftText].filter(Boolean).join(' · ')

          return (
            <ResumeRow
              key={entry.media.id}
              cover={media.cover_url}
              title={displayTitle(media)}
              detail={detail}
              progress={!entry.completed && entry.duration ? progressPercent : undefined}
              resumeLabel={`Resume ${displayTitle(media)}, episode ${entry.episode_number}`}
              onResume={() => handleContinueWatching(entry)}
              actions={
                mobile ? (
                  <button
                    onClick={() => setMenuEntry(entry)}
                    aria-label={`More actions for ${displayTitle(media)}`}
                    className="w-11 h-11 grid place-items-center text-ink"
                  >
                    <MoreVertical size={20} />
                  </button>
                ) : (
                  <>
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        setSelectedMedia(media)
                      }}
                      aria-label={`Details for ${displayTitle(media)}`}
                      title="View Details"
                      className="w-11 h-11 grid place-items-center text-ink hover:bg-hover rounded-full"
                    >
                      <Info size={18} />
                    </button>
                    <button
                      onClick={(e) => handleRemove(e, entry.media.id, entry.media.title)}
                      aria-label={`Remove ${displayTitle(media)} from Continue Watching`}
                      title="Remove from Continue Watching"
                      className="w-11 h-11 grid place-items-center text-ink hover:bg-hover rounded-full"
                    >
                      <X size={18} />
                    </button>
                  </>
                )
              }
            />
          )
        })}
      </div>

      {menuEntry && (
        <BottomSheet isOpen onClose={() => setMenuEntry(null)} title={displayTitle(menuEntry.media)}>
          <SheetOption
            icon={<Play size={20} />}
            onClick={() => {
              handleContinueWatching(menuEntry)
              setMenuEntry(null)
            }}
          >
            {menuEntry.completed ? 'Resume' : `Resume EP ${menuEntry.episode_number}`}
          </SheetOption>
          <SheetOption
            icon={<SkipForward size={20} />}
            onClick={() => {
              playNext(menuEntry)
              setMenuEntry(null)
            }}
          >
            Play next
          </SheetOption>
          <SheetOption
            icon={<List size={20} />}
            onClick={() => {
              setSelectedMedia(toSearchResult(menuEntry))
              setMenuEntry(null)
            }}
          >
            Episodes &amp; details
          </SheetOption>
          <SheetOption
            icon={<Check size={20} />}
            disabled={menuEntry.completed}
            onClick={() => {
              void markWatched(menuEntry)
              setMenuEntry(null)
            }}
          >
            Mark watched
          </SheetOption>
          <SheetOption
            destructive
            icon={<X size={20} />}
            onClick={() => {
              void handleRemove({ stopPropagation: () => {} } as React.MouseEvent, menuEntry.media.id, menuEntry.media.title)
              setMenuEntry(null)
            }}
          >
            Remove from Continue Watching
          </SheetOption>
        </BottomSheet>
      )}

      {/* Media Detail Modal */}
      {selectedMedia && (
        <MediaDetailModal
          media={selectedMedia}
          extensionId={allanimeExtId || undefined}
          isOpen={true}
          onClose={() => setSelectedMedia(null)}
          onMediaChange={setSelectedMedia}
        />
      )}
    </RowSection>
  )
}
