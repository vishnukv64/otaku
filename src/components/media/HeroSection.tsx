/**
 * HeroSection Component
 *
 * Zine lead story: auto-rotating trending carousel with a serif headline,
 * poster + stat column, and Watch / More Info / Trailer actions.
 */

import { useState, useEffect } from 'react'
import { Play, Info, Film, X } from 'lucide-react'
import type { SearchResult } from '@/types/extension'
import { stripTags } from '@/utils/stripTags'

interface HeroSectionProps {
  media: SearchResult
  onWatch: () => void
  onMoreInfo: () => void
  totalItems?: number
  currentIndex?: number
  onIndexChange?: (index: number) => void
  onTrailerStateChange?: (playing: boolean) => void
}

export function HeroSection({
  media,
  onWatch,
  onMoreInfo,
  totalItems = 1,
  currentIndex = 0,
  onIndexChange,
  onTrailerStateChange,
}: HeroSectionProps) {
  const [showTrailer, setShowTrailer] = useState(false)

  // Build embed URL with autoplay + mute for inline playback
  const trailerEmbedUrl = media.trailer_url
    ? media.trailer_url.includes('?')
      ? `${media.trailer_url}&mute=1`
      : `${media.trailer_url}?autoplay=1&mute=1`
    : null

  // Reset trailer when media changes (hero rotation)
  useEffect(() => {
    setShowTrailer(false) // eslint-disable-line react-hooks/set-state-in-effect
  }, [media.id])

  // Notify parent when trailer state changes
  useEffect(() => {
    onTrailerStateChange?.(showTrailer)
  }, [showTrailer])

  const meta = [
    media.media_type ? (media.media_type === 'anime' ? 'TV' : media.media_type) : null,
    media.available_episodes ? `${media.available_episodes} episodes` : null,
    media.year ? String(media.year) : null,
    media.genres?.length ? media.genres.slice(0, 3).join(', ') : null,
  ].filter(Boolean) as string[]
  const hasRating = media.rating != null && media.rating > 0

  return (
    // Zine front page (zine-home.html): one lead story with a serif headline, poster + stat column on the right.
    <section
      className="relative grid grid-cols-[minmax(0,7fr)_minmax(0,5fr)] gap-12 pt-10 pb-11 border-b border-rule"
      aria-roledescription="carousel"
      aria-label="Trending"
    >
      <div className="min-w-0">
        <p className="font-display italic text-[20px] leading-[1.3] text-cobalt">Trending Now</p>
        <h1 className="font-display font-bold text-ink text-[clamp(48px,6.4vw,92px)] leading-[0.92] tracking-[-0.025em] mt-2.5 mb-[18px] line-clamp-3 [text-wrap:balance]">
          {media.title}
        </h1>
        <p className="flex flex-wrap gap-x-3.5 gap-y-1 text-sm text-ink-3 mb-1.5">
          {hasRating && <span className="font-bold text-ink">★ {media.rating!.toFixed(1)}</span>}
          {meta.map((m) => (
            <span key={m}>{m}</span>
          ))}
        </p>
        {media.description && (
          <p className="font-display text-[22px] leading-[1.45] text-ink-2 max-w-[34ch] mt-3 mb-[22px] line-clamp-4">
            {stripTags(media.description)}
          </p>
        )}
        <div className="flex flex-wrap gap-2.5">
          <button
            onClick={onWatch}
            className="inline-flex items-center gap-2 min-h-[44px] px-[18px] bg-cobalt text-on-accent text-[15px] font-semibold hover:bg-cobalt-hover"
          >
            <Play size={18} fill="currentColor" />
            Watch Now
          </button>
          <button
            onClick={onMoreInfo}
            className="inline-flex items-center gap-2 min-h-[44px] px-[18px] border border-ink text-ink text-[15px] font-semibold hover:bg-hover"
          >
            <Info size={18} />
            More Info
          </button>
          {trailerEmbedUrl && import.meta.env.DEV && (
            <button
              onClick={() => setShowTrailer(true)}
              className="inline-flex items-center gap-2 min-h-[44px] px-[18px] text-ink text-[15px] font-semibold hover:bg-hover"
            >
              <Film size={18} />
              Trailer
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-3.5 items-end min-w-0">
        <div
          data-theme="night"
          className="relative aspect-[3/4] max-h-[460px] w-full overflow-hidden bg-raised"
        >
          <button onClick={onMoreInfo} aria-label={media.title} className="absolute inset-0 block">
            {media.cover_url && (
              <img
                src={media.cover_url}
                alt=""
                className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-500 ${showTrailer ? 'opacity-0' : 'opacity-100'}`}
              />
            )}
          </button>
          {showTrailer && trailerEmbedUrl && (
            <iframe
              src={trailerEmbedUrl}
              className="absolute inset-0 w-full h-full"
              allow="autoplay; encrypted-media"
              allowFullScreen
              title={`${media.title} trailer`}
            />
          )}
        </div>
        <div className="text-[13px] text-ink-2">
          {hasRating && (
            <div className="border-t border-rule py-2">
              <b className="block font-display text-[22px] leading-[1.05] text-ink">
                {media.rating!.toFixed(1)}
              </b>
              Score
            </div>
          )}
          <div className="border-t border-rule py-2">
            <b className="block font-display text-[22px] leading-[1.05] text-ink">
              #{media.rank ?? currentIndex + 1}
            </b>
            {media.rank ? 'Top rated' : 'Trending'}
          </div>
          {media.available_episodes ? (
            <div className="border-t border-rule py-2">
              <b className="block font-display text-[22px] leading-[1.05] text-ink">
                {media.available_episodes}
              </b>
              Episodes
            </div>
          ) : media.year ? (
            <div className="border-t border-rule py-2">
              <b className="block font-display text-[22px] leading-[1.05] text-ink">{media.year}</b>
              Year
            </div>
          ) : null}
        </div>
      </div>

      {showTrailer && (
        <button
          onClick={() => setShowTrailer(false)}
          className="absolute top-12 right-2 z-20 w-11 h-11 bg-ink text-paper flex items-center justify-center"
          aria-label="Close trailer"
        >
          <X size={20} />
        </button>
      )}

      {totalItems > 1 && onIndexChange && !showTrailer && (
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
