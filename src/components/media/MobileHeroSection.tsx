import { useRef, useState } from 'react'
import { Play, Plus, Check } from 'lucide-react'
import { addToLibrary } from '@/utils/tauri-commands'
import { notifyError } from '@/utils/notify'
import { stripTags } from '@/utils/stripTags'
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
    // Zine phone lead story (zine-home.html): headline + small poster, Play / My List, slide dots.
    <section
      className="relative -mx-4 px-4 pt-4 pb-11 border-b border-rule"
      aria-roledescription="carousel"
      aria-label="Trending"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_112px] gap-3.5 items-start">
        <div className="min-w-0">
          <p className="font-display italic text-base text-cobalt">
            {rank != null && rank <= 10 ? `Top 10 · #${rank} today` : 'Trending Now'}
          </p>
          <h1 className="font-display font-bold text-ink text-[36px] leading-[0.95] tracking-[-0.02em] mt-1 mb-2 line-clamp-4">
            {media.title}
          </h1>
        </div>
        <button
          onClick={onMoreInfo}
          aria-label={media.title}
          data-theme="night"
          className="block aspect-[3/4] overflow-hidden bg-raised"
        >
          {media.cover_url && (
            <img src={media.cover_url} alt="" className="w-full h-full object-cover" />
          )}
        </button>
      </div>

      <p className="flex flex-wrap gap-x-3 text-[13px] text-ink-3 mb-1">
        {media.rating ? (
          <span className="font-bold text-ink">★ {media.rating.toFixed(1)}</span>
        ) : null}
        {media.year && <span>{media.year}</span>}
        {media.status && media.status.toLowerCase() !== 'unknown' && (
          <span className="capitalize">{media.status.toLowerCase()}</span>
        )}
      </p>

      {media.description && (
        <p className="font-display text-[15px] leading-[1.4] text-ink-2 mb-3 line-clamp-4">
          {stripTags(media.description)}
        </p>
      )}

      <div className="flex items-center">
        <button
          onClick={onWatch}
          className="flex min-h-[44px] items-center justify-center gap-2 bg-cobalt px-[22px] text-[15px] font-semibold text-on-accent"
        >
          <Play size={16} fill="currentColor" />
          Play
        </button>
        <button
          onClick={() => void addToList()}
          disabled={added}
          className="flex min-h-[44px] items-center justify-center gap-2 border border-ink px-[22px] text-[15px] font-semibold text-ink"
        >
          {added ? <Check size={16} /> : <Plus size={16} />}
          My List
        </button>
      </div>

      {/* Seven dots fit the row; longer carousels (swipe and auto-rotate cover every item) show a counter. */}
      {totalItems > 7 && (
        <p className="absolute left-0 bottom-0 flex h-11 items-center px-4 font-mono text-xs text-ink-2">
          {currentIndex + 1} / {totalItems}
        </p>
      )}
      {totalItems > 1 && totalItems <= 7 && onIndexChange && (
        <div className="absolute left-0 bottom-0 flex" role="group" aria-label="Slides">
          {Array.from({ length: totalItems }).map((_, index) => (
            <button
              key={index}
              onClick={() => onIndexChange(index)}
              className="w-11 h-11 grid place-items-center"
              aria-label={`Go to slide ${index + 1}`}
              aria-current={index === currentIndex ? 'true' : undefined}
            >
              <i
                className={`block w-2 h-2 rounded-full border border-ink ${index === currentIndex ? 'bg-ink' : ''}`}
              />
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
