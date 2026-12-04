import { useRef, useState } from 'react'
import { Play, Plus, Check } from 'lucide-react'
import { addToLibrary } from '@/utils/tauri-commands'
import { notifyError } from '@/utils/notify'
import type { SearchResult } from '@/types/extension'

interface MobileHeroSectionProps {
  media: SearchResult
  onWatch: () => void
  onMoreInfo: () => void
  totalItems?: number
  currentIndex?: number
  onIndexChange?: (index: number) => void
  /** 1-based rank in Anime Top 10 today, shown as a badge */
  rank?: number
}

export function MobileHeroSection({
  media,
  onWatch,
  onMoreInfo,
  totalItems = 1,
  currentIndex = 0,
  onIndexChange,
  rank,
}: MobileHeroSectionProps) {
  const touchStartX = useRef(0)
  const [added, setAdded] = useState(false)
  const addToList = async () => {
    try {
      await addToLibrary(media.id, 'plan_to_watch')
      setAdded(true)
    } catch {
      notifyError('Failed', 'Could not add to My List')
    }
  }

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX
  }

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (!onIndexChange || totalItems <= 1) return
    const deltaX = e.changedTouches[0].clientX - touchStartX.current
    if (Math.abs(deltaX) < 50) return // ignore small swipes

    if (deltaX < 0) {
      // Swipe left → next
      const next = currentIndex + 1 < totalItems ? currentIndex + 1 : 0
      onIndexChange(next)
    } else {
      // Swipe right → previous
      const prev = currentIndex - 1 >= 0 ? currentIndex - 1 : totalItems - 1
      onIndexChange(prev)
    }
  }

  return (
    // Text sits on cover art, so the hero stays night in both themes.
    <div
      data-theme="night"
      className="relative mx-auto mb-6 w-full overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-glass-border)] shadow-[0_12px_40px_rgba(0,0,0,0.5)]"
      style={{ height: '62vh', maxHeight: 560 }}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Full-width poster background */}
      {media.cover_url ? (
        <img
          src={media.cover_url}
          alt={media.title}
          className="absolute inset-0 w-full h-full object-cover"
        />
      ) : (
        <div className="absolute inset-0 bg-[var(--color-bg-secondary)]" />
      )}

      {/* Gradient overlay at bottom */}
      <div onClick={onMoreInfo} className="absolute inset-0 bg-gradient-to-t from-[var(--color-bg-primary)] via-black/50 to-transparent" />

      {/* Content overlaid at bottom */}
      <div className="absolute bottom-0 left-0 right-0 p-5">
        {/* Title */}
        {rank != null && rank <= 10 && (
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-white">
            <em className="rounded-[3px] bg-[var(--color-accent-primary)] px-1.5 py-px font-display font-extrabold not-italic">TOP 10</em>
            #{rank} in Anime today
          </div>
        )}
        <h1 className="text-2xl font-bold mb-1.5 drop-shadow-lg line-clamp-2">
          {media.title}
        </h1>

        {/* Metadata */}
        <div className="flex items-center gap-3 text-sm mb-2">
          {media.rating && (
            <span className="flex items-center gap-1 text-yellow-400 font-bold">
              ★ {media.rating.toFixed(1)}
            </span>
          )}
          {media.year && (
            <>
              {media.rating && <span className="text-[var(--color-text-muted)]">·</span>}
              <span className="text-[var(--color-text-secondary)]">{media.year}</span>
            </>
          )}
          {media.status && media.status.toLowerCase() !== 'unknown' && (
            <>
              <span className="text-[var(--color-text-muted)]">·</span>
              <span className="text-[var(--color-text-secondary)] capitalize">
                {media.status.toLowerCase()}
              </span>
            </>
          )}
        </div>

        {/* Description */}
        {media.description && (
          <p className="text-xs text-[var(--color-text-secondary)] mb-4 line-clamp-2">
            {media.description.replace(/<[^>]*>/g, '')}
          </p>
        )}

        {/* Action Buttons */}
        <div className="flex items-center gap-3">
          <button
            onClick={onWatch}
            className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-full bg-white px-5 text-sm font-semibold text-black"
          >
            <Play size={16} fill="currentColor" />
            Play
          </button>
          <button
            onClick={() => void addToList()}
            disabled={added}
            className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-full bg-white/20 px-5 text-sm font-semibold text-white backdrop-blur-sm"
          >
            {added ? <Check size={16} /> : <Plus size={16} />}
            My List
          </button>
        </div>

        {/* Carousel dots */}
        {totalItems > 1 && onIndexChange && (
          <div className="flex items-center gap-1.5 mt-4">
            {Array.from({ length: Math.min(totalItems, 20) }).map((_, index) => (
              <button
                key={index}
                onClick={() => onIndexChange(index)}
                className={`h-1 rounded-full transition-all ${
                  index === currentIndex
                    ? 'w-8 bg-[var(--color-accent-primary)]'
                    : 'w-5 bg-white/40'
                }`}
                aria-label={`Go to slide ${index + 1}`}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
