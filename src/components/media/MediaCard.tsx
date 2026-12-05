/**
 * MediaCard Component
 *
 * Displays anime/manga with cover image, title, and metadata.
 * Features Netflix-style hover scale effect with popover.
 * Supports status badges for library, favorites, and watch/read progress.
 *
 * Uses unified release state hook for NEW badge (V2 release tracking).
 */

import type { SearchResult } from '@/types/extension'
import type { MediaStatus } from '@/contexts/MediaStatusContext'
import { getShortStatusLabel, getStatusColor } from '@/contexts/MediaStatusContext'
import { Heart, BookmarkCheck, Bell } from 'lucide-react'
import { useReleaseState } from '@/hooks/useReleaseStates'
import { useProxiedImage } from '@/hooks/useProxiedImage'
import { PosterQuickActions, usePosterLongPress } from './PosterQuickActions'

/** Format episode date for display */
function formatEpisodeDate(epDate: { year: number; month: number; date: number }): string {
  const now = new Date()
  const episodeDate = new Date(epDate.year, epDate.month, epDate.date)
  const diffTime = now.getTime() - episodeDate.getTime()
  const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24))

  if (diffDays === 0) return 'Today'
  if (diffDays === 1) return 'Yesterday'
  if (diffDays < 7) return `${diffDays}d ago`

  // Format as "Jan 22"
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ]
  return `${months[epDate.month]} ${epDate.date}`
}

/** Check if anime is currently airing */
function isAiring(status?: string): boolean {
  if (!status) return false
  const s = status.toLowerCase()
  return (
    s === 'releasing' ||
    s === 'ongoing' ||
    s === 'airing' ||
    s === 'currently airing' ||
    s.includes('airing') ||
    s.includes('ongoing') ||
    s.includes('releasing')
  )
}

interface MediaCardProps {
  media: SearchResult
  onClick?: () => void
  /** Progress bar for continue watching/reading */
  progress?: {
    current: number
    total: number
    episodeNumber?: number
    /** True when this is the next episode to watch (previous was completed) */
    isNextEpisode?: boolean
  }
  /** Media status from useMediaStatus hook */
  status?: MediaStatus
  /** Rank number to display (e.g., 1-10 for Top 10 carousel) */
  rank?: number
}

export function MediaCard({ media, onClick, progress, status, rank }: MediaCardProps) {
  const { src: coverSrc } = useProxiedImage(media.cover_url || '')
  const press = usePosterLongPress()

  // Use unified release state hook (V2) for NEW badge
  // Only fetch release state if user is tracking/watching this media
  const shouldCheckRelease =
    !progress && (status?.isTracked || status?.isWatching) && isAiring(media.status)
  const { hasNewRelease } = useReleaseState(shouldCheckRelease ? media.id : undefined)

  // Show NEW badge when:
  // 1. User is tracking/watching
  // 2. Not in progress view (continue watching section)
  // 3. Anime is currently airing
  // 4. V2 release tracking detected a new release
  const showNewBadge = shouldCheckRelease && hasNewRelease

  // Badge priority system (show only the most relevant badge on the right)
  // Priority: Favorite > Currently Watching/Reading > Library Status > Tracking
  let rightBadge: 'favorite' | 'watching' | 'library' | 'tracking' | null = null

  if (status?.isFavorite) {
    rightBadge = 'favorite'
  } else if (!progress && (status?.isWatching || status?.isReading)) {
    rightBadge = 'watching'
  } else if (!progress && status?.inLibrary && status.libraryStatus) {
    rightBadge = 'library'
  } else if (status?.isTracked) {
    rightBadge = 'tracking'
  }

  // Latest episode badge for airing anime (hide if showing NEW badge)
  const showLatestEpisode =
    !progress &&
    !showNewBadge &&
    isAiring(media.status) &&
    media.latest_episode &&
    media.latest_episode_date

  return (
    <div className="relative w-full group/card">
      <button
        className="w-full cursor-pointer text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-cobalt focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
        onClick={onClick}
        {...press.handlers}
      >
        {/* Zine card (zine-home.html): square poster, caption below it. The poster is a night
            island so its badges and hover overlay keep white text on art in both themes. */}
        <div
          data-theme="night"
          className="relative w-full aspect-[2/3] overflow-hidden bg-[var(--color-card)]"
        >
          {/* Cover Image */}
          {coverSrc ? (
            <img
              src={coverSrc}
              alt={media.title}
              className="w-full h-full object-cover"
              loading="lazy"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-[var(--color-panel)]">
              <svg
                width="40"
                height="40"
                viewBox="0 0 24 24"
                fill="none"
                stroke="var(--color-text-dim)"
                strokeWidth="1.5"
              >
                <rect x="2" y="7" width="20" height="15" rx="2" ry="2" />
                <polyline points="17 2 12 7 7 2" />
              </svg>
            </div>
          )}

          {/* Status Badge - Top Right Corner */}
          <div className="absolute top-1.5 right-1.5 pointer-events-auto">
            {rightBadge === 'favorite' && (
              <div
                className="p-1.5 bg-flag/90 rounded-md shadow-lg backdrop-blur-sm"
                title="Favorite"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
              >
                <Heart size={14} className="text-white fill-white" />
              </div>
            )}

            {rightBadge === 'watching' && (
              <div
                className="px-2 py-1 bg-blue-500/90 text-white text-[10px] font-semibold rounded-md shadow-lg backdrop-blur-sm"
                title={status?.isWatching ? 'Currently Watching' : 'Currently Reading'}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
              >
                {status?.isWatching ? 'Watching' : 'Reading'}
              </div>
            )}

            {rightBadge === 'library' && status?.libraryStatus && (
              <div
                className={`px-2 py-1 ${getStatusColor(status.libraryStatus)} text-white text-[10px] font-semibold rounded-md flex items-center gap-1 shadow-lg backdrop-blur-sm`}
                title={`In Library: ${getShortStatusLabel(status.libraryStatus)}`}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
              >
                <BookmarkCheck size={10} />
                <span className="hidden sm:inline">
                  {getShortStatusLabel(status.libraryStatus)}
                </span>
              </div>
            )}

            {rightBadge === 'tracking' && (
              <div
                className="p-1.5 bg-cobalt rounded-md shadow-lg backdrop-blur-sm"
                title="Tracking for new episodes"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
              >
                <Bell size={14} className="text-white" />
              </div>
            )}
          </div>

          {/* NEW Episode Badge */}
          {showNewBadge && (
            <div
              className="absolute top-0 left-0 px-[7px] py-[5px] bg-flag text-white text-[12px] font-bold leading-none"
              title={`New Episode ${media.latest_episode} Available!`}
            >
              NEW
            </div>
          )}

          {/* Latest Episode Badge (for airing anime) */}
          {showLatestEpisode && (
            <div
              className="absolute top-1.5 left-1.5 px-2 py-1 bg-green text-white text-[10px] font-semibold rounded-md shadow-lg backdrop-blur-sm"
              title={`Latest: Episode ${media.latest_episode}`}
            >
              EP {media.latest_episode} • {formatEpisodeDate(media.latest_episode_date!)}
            </div>
          )}

          {/* Continue Watching Badge */}
          {progress && (
            <div
              className={`absolute top-2 left-2 px-2 py-1 text-white text-xs font-semibold rounded backdrop-blur-sm ${
                progress.isNextEpisode ? 'bg-green-500/90' : 'bg-[var(--color-accent-primary)]/90'
              }`}
            >
              {progress.isNextEpisode
                ? `Next: EP ${progress.episodeNumber}`
                : `EP ${progress.episodeNumber}`}
            </div>
          )}

          {/* Circular Play Button Overlay (on hover) */}
          <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover/card:opacity-100 transition-opacity duration-200 bg-black/35">
            <div className="w-[42px] h-[42px] rounded-full bg-[var(--color-accent-primary)] text-on-accent flex items-center justify-center">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                <polygon points="5 3 19 12 5 21 5 3" />
              </svg>
            </div>
          </div>

          {/* Progress Bar */}
          {progress && !progress.isNextEpisode && progress.total > 0 && (
            <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-black/60 z-[2]">
              <div
                className="h-full bg-[var(--color-accent-primary)]"
                style={{ width: `${(progress.current / progress.total) * 100}%` }}
              />
            </div>
          )}

          {/* Rank Number Overlay (for Top 10 carousel) */}
          {rank != null && (
            <div className="absolute -left-2 bottom-0 z-[5] pointer-events-none select-none">
              <span
                className="text-[80px] font-extrabold font-display leading-none"
                style={{
                  color: 'transparent',
                  WebkitTextStroke: '2px rgba(255,255,255,0.7)',
                  textShadow: '0 0 20px rgba(0,0,0,0.8)',
                }}
              >
                {rank}
              </span>
            </div>
          )}
        </div>

        {/* Caption */}
        <div className="pt-2">
          <h3 className="font-display text-[15px] font-bold leading-tight text-ink line-clamp-2">
            {media.title}
          </h3>
          <div className="mt-0.5 flex items-center gap-1.5 text-[12.5px] text-ink-3">
            {media.rating != null && media.rating > 0 && (
              <span className="font-semibold text-ink">★ {media.rating.toFixed(1)}</span>
            )}
            {media.media_type && (
              <span className="uppercase">
                {media.media_type === 'anime' ? 'TV' : media.media_type}
              </span>
            )}
          </div>
        </div>
      </button>
      {press.open && (
        <PosterQuickActions
          media={media}
          isOpen
          onClose={() => press.setOpen(false)}
          onDetails={onClick}
        />
      )}
    </div>
  )
}

/**
 * MediaCardSkeleton - Loading state with shimmer effect
 */
export function MediaCardSkeleton() {
  return (
    <div className="relative w-full">
      <div className="aspect-[2/3] overflow-hidden">
        <div className="w-full h-full shimmer-bg" />
      </div>
      {/* Caption skeleton */}
      <div className="pt-2">
        <div className="h-3.5 bg-raised w-3/4 mb-2" />
        <div className="h-3 bg-raised w-1/3" />
      </div>
    </div>
  )
}
