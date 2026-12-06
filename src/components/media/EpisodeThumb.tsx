import { useState } from 'react'

/**
 * Episode still that fades in once loaded over a shimmer. A still that fails to load
 * falls back to `fallback` (the show art); with neither, renders nothing so the caller's
 * placeholder shows.
 */
export function EpisodeThumb({
  src,
  fallback,
  alt = '',
  dimFallback = false,
}: {
  src?: string
  fallback?: string
  alt?: string
  dimFallback?: boolean
}) {
  const [failed, setFailed] = useState<string[]>([])
  const [loaded, setLoaded] = useState<string>()
  const url = [src, fallback].find((u) => u && !failed.includes(u))
  if (!url) return null
  const shown = loaded === url
  return (
    <>
      {!shown && <span className="absolute inset-0 shimmer-bg" aria-hidden="true" />}
      <img
        src={url}
        alt={alt}
        loading="lazy"
        onLoad={() => setLoaded(url)}
        onError={() => setFailed((f) => [...f, url])}
        className={`relative h-full w-full object-cover transition-opacity duration-300 ${
          !shown ? 'opacity-0' : dimFallback && url !== src ? 'opacity-70' : 'opacity-100'
        }`}
      />
    </>
  )
}

/** Shimmer block for a text line while episode metadata loads. */
export function SkeletonBar({ className }: { className: string }) {
  return <span className={`block shimmer-bg ${className}`} aria-hidden="true" />
}
