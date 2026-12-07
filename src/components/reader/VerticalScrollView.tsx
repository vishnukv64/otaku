/**
 * VerticalScrollView - Smooth vertical scroll mode for manga reading
 * Optimized to prevent layout shifts and provide buttery-smooth scrolling
 *
 * Webtoon mode (gap=0): Images are stacked seamlessly with consistent width
 * Vertical mode (gap>0): Images are displayed with gaps between them
 */

import { useState, useRef, useEffect, useCallback, useMemo } from 'react'
import { Loader2, ImageOff, RefreshCw } from 'lucide-react'
import { isMobile } from '@/utils/platform'
import { cn } from '@/lib/utils'
import type { ChapterImage } from '@/types/extension'
import { FitMode } from '@/store/readerStore'
import { useProxiedImage } from '@/hooks/useProxiedImage'

interface VerticalScrollViewProps {
  images: ChapterImage[]
  fitMode: FitMode
  zoom: number
  onPageChange: (page: number) => void
  initialPage?: number
  preloadCount?: number
  gap?: number
  className?: string
}

// Max width for webtoon mode to ensure consistent image widths
const WEBTOON_MAX_WIDTH = 800

/** Sub-component for each page image - uses proxy hook for remote URLs */
function ScrollPageImageInner({
  image,
  onRetry,
  shouldLoad,
  isWebtoonMode,
  imageStyle,
  onLoad,
  onError,
}: {
  image: ChapterImage
  onRetry: () => void
  shouldLoad: boolean
  isWebtoonMode: boolean
  imageStyle: React.CSSProperties
  onLoad: () => void
  onError: () => void
}) {
  const {
    src,
    loading: proxyLoading,
    error: proxyError,
  } = useProxiedImage(
    image.url,
    !shouldLoad // skip proxying until image enters preload range
  )

  const [imgLoaded, setImgLoaded] = useState(false)
  const [imgError, setImgError] = useState(false)

  const handleLoad = () => {
    setImgLoaded(true)
    onLoad()
  }

  const handleError = () => {
    setImgError(true)
    onError()
  }

  const hasError = proxyError || imgError
  const isFullyLoaded = imgLoaded && !!src

  // Error state
  if (hasError) {
    return (
      <div
        className={cn(
          'flex flex-col items-center justify-center text-[var(--color-text-muted)]',
          isMobile()
            ? 'my-[5px] h-[260px] gap-1.5 bg-[var(--color-surface)] px-5 text-[var(--color-text-secondary)]'
            : 'py-20'
        )}
      >
        <ImageOff className="w-12 h-12 mb-2" />
        <p className="text-sm">Failed to load page {image.page}</p>
        {isMobile() && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-2 flex min-h-11 items-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-ink-3)] px-[18px] text-[15px] font-semibold text-white"
          >
            <RefreshCw size={16} aria-hidden="true" /> Retry
          </button>
        )}
      </div>
    )
  }

  // Image is proxied and ready to render (or already loaded)
  if (src && !hasError) {
    return (
      <div className={cn('relative', isWebtoonMode && 'w-full')}>
        {/* Loading spinner - shown while <img> element loads the blob */}
        {!isFullyLoaded && (
          <div
            className={cn(
              'flex items-center justify-center',
              isMobile() ? 'bg-[rgba(42,42,42,0.5)]' : 'bg-[var(--color-bg-secondary)]/30'
            )}
            style={{ minHeight: isWebtoonMode ? '300px' : '50vh', width: '100%' }}
          >
            <Loader2 className="w-8 h-8 animate-spin text-[var(--color-accent-primary)]" />
          </div>
        )}
        <img
          src={src}
          alt={`Page ${image.page}`}
          onLoad={handleLoad}
          onError={handleError}
          style={{
            ...imageStyle,
            display: isFullyLoaded ? 'block' : 'none',
          }}
          className={cn('select-none', isWebtoonMode && 'w-full')}
          loading="eager"
          decoding="async"
          draggable={false}
        />
      </div>
    )
  }

  // Proxy is loading or not started yet (skipped)
  return (
    <div
      className={cn(
        'w-full flex items-center justify-center',
        isMobile() ? 'bg-[rgba(42,42,42,0.5)]' : 'bg-[var(--color-bg-secondary)]/20'
      )}
      style={{
        aspectRatio: isWebtoonMode ? '3/4' : '2/3',
        maxHeight: isWebtoonMode ? '400px' : '100vh',
      }}
    >
      {proxyLoading ? (
        <Loader2 className="w-8 h-8 animate-spin text-[var(--color-accent-primary)]" />
      ) : (
        <span className="text-sm text-[var(--color-text-muted)]">Page {image.page}</span>
      )}
    </div>
  )
}

function ScrollPageImage(
  props: Omit<React.ComponentProps<typeof ScrollPageImageInner>, 'onRetry'>
) {
  const [attempt, setAttempt] = useState(0)
  return <ScrollPageImageInner key={attempt} {...props} onRetry={() => setAttempt((a) => a + 1)} />
}

export function VerticalScrollView({
  images,
  fitMode,
  zoom,
  onPageChange,
  initialPage = 1,
  preloadCount = 5,
  gap = 0,
  className,
}: VerticalScrollViewProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const imageRefs = useRef<Map<number, HTMLDivElement>>(new Map())

  // Use refs for scroll tracking to avoid re-renders during scroll
  const visiblePageRef = useRef(initialPage)
  const hasScrolledToInitial = useRef(false)
  const onPageChangeRef = useRef(onPageChange)

  // Keep onPageChange ref updated
  useEffect(() => {
    onPageChangeRef.current = onPageChange
  }, [onPageChange])

  // State for triggering preload range updates (throttled)
  const [preloadCenter, setPreloadCenter] = useState(initialPage)

  // Scroll to initial page only once on mount
  useEffect(() => {
    if (initialPage > 1 && !hasScrolledToInitial.current && containerRef.current) {
      const timer = setTimeout(() => {
        const targetRef = imageRefs.current.get(initialPage)
        if (targetRef) {
          targetRef.scrollIntoView({ behavior: 'auto', block: 'start' })
          hasScrolledToInitial.current = true
        }
      }, 100)
      return () => clearTimeout(timer)
    } else {
      hasScrolledToInitial.current = true
    }
  }, [initialPage]) // Re-run when initialPage changes

  // Track visible page using Intersection Observer - no state updates during scroll
  useEffect(() => {
    if (!containerRef.current) return

    const observer = new IntersectionObserver(
      (entries) => {
        let maxRatio = 0
        let mostVisiblePage = visiblePageRef.current

        entries.forEach((entry) => {
          if (entry.isIntersecting && entry.intersectionRatio > maxRatio) {
            const page = parseInt(entry.target.getAttribute('data-page') || '1', 10)
            maxRatio = entry.intersectionRatio
            mostVisiblePage = page
          }
        })

        // Only call onPageChange if page actually changed
        if (mostVisiblePage !== visiblePageRef.current && maxRatio > 0.2) {
          visiblePageRef.current = mostVisiblePage
          // Use ref to call without causing dependency changes
          onPageChangeRef.current(mostVisiblePage)
        }
      },
      {
        root: containerRef.current,
        rootMargin: '-30% 0px -30% 0px', // Consider middle 40% of viewport
        threshold: [0, 0.1, 0.2, 0.3, 0.5],
      }
    )

    // Observe all image containers
    imageRefs.current.forEach((ref) => {
      observer.observe(ref)
    })

    return () => observer.disconnect()
  }, [images.length]) // Only recreate observer when images change

  // Throttled preload center update (every 500ms max)
  useEffect(() => {
    const updatePreloadCenter = () => {
      if (visiblePageRef.current !== preloadCenter) {
        setPreloadCenter(visiblePageRef.current)
      }
    }

    // Use a slower interval to update preload range
    const intervalId = setInterval(updatePreloadCenter, 500)

    return () => {
      clearInterval(intervalId)
    }
  }, [preloadCenter])

  // Memoize shouldLoadImage check
  const shouldLoadImage = useCallback(
    (page: number): boolean => {
      return Math.abs(page - preloadCenter) <= preloadCount
    },
    [preloadCenter, preloadCount]
  )

  // Check if we're in seamless webtoon mode (no gap between images)
  const isWebtoonMode = gap === 0

  // Memoize image style
  const imageStyle = useMemo((): React.CSSProperties => {
    const baseStyle: React.CSSProperties = {
      transform: zoom !== 1 ? `scale(${zoom})` : undefined,
      transformOrigin: 'top center',
    }

    // In webtoon mode, force consistent width for seamless stacking
    if (isWebtoonMode) {
      return {
        ...baseStyle,
        width: '100%',
        height: 'auto',
        display: 'block', // Remove any inline spacing
      }
    }

    switch (fitMode) {
      case 'width':
        return { ...baseStyle, width: '100%', height: 'auto' }
      case 'height':
        return { ...baseStyle, maxHeight: '100vh', width: 'auto' }
      case 'original':
        return { ...baseStyle }
      case 'contain':
      default:
        return { ...baseStyle, maxWidth: '100%', height: 'auto' }
    }
  }, [fitMode, zoom, isWebtoonMode])

  // Stable callbacks for image load/error (no-op since state is in sub-components)
  const handleImageLoad = useCallback((_page: number) => {}, [])
  const handleImageError = useCallback((_page: number) => {}, [])

  return (
    <div
      ref={containerRef}
      data-reader-scroll
      className={cn('w-full h-full overflow-y-auto overflow-x-hidden', className)}
      style={{
        WebkitOverflowScrolling: 'touch', // Smooth momentum scrolling on iOS/macOS
        overscrollBehavior: 'contain', // Prevent scroll chaining
        scrollBehavior: 'smooth', // Smooth scroll for better UX
      }}
    >
      {/*
        Webtoon mode: Use a fixed-width centered container so all images align perfectly
        Vertical mode: Use full width with centered images
      */}
      <div
        className={cn('flex flex-col w-full', isWebtoonMode ? 'mx-auto' : 'items-center')}
        style={{
          gap: `${gap}px`,
          maxWidth: isWebtoonMode ? `${WEBTOON_MAX_WIDTH}px` : undefined,
        }}
      >
        {images.map((image, idx) => (
          <div
            key={`${image.page}-${idx}`}
            ref={(el) => {
              if (el) {
                imageRefs.current.set(image.page, el)
                el.setAttribute('data-page', String(image.page))
              }
            }}
            className={cn('relative', isWebtoonMode ? 'w-full' : 'w-full flex justify-center')}
          >
            <ScrollPageImage
              image={image}
              shouldLoad={shouldLoadImage(image.page)}
              isWebtoonMode={isWebtoonMode}
              imageStyle={imageStyle}
              onLoad={() => handleImageLoad(image.page)}
              onError={() => handleImageError(image.page)}
            />
          </div>
        ))}

        {/* Bottom padding for last page visibility */}
        <div className="h-[20vh]" />
      </div>
    </div>
  )
}
