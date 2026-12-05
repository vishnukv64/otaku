/**
 * SpotlightSearch Component
 *
 * A macOS Spotlight-style search modal that can be triggered with Cmd+K
 * from anywhere in the app. Features:
 * - Global search for both anime AND manga
 * - Instant search with debouncing
 * - Keyboard navigation
 * - Click or Enter to select results
 */

import { useEffect, useState, useRef, useCallback } from 'react'
import { Search, Loader2, X, Star, ChevronRight, Tv, BookOpen } from 'lucide-react'
import { jikanSearchAnime, jikanSearchManga } from '@/utils/tauri-commands'
import { MediaDetailModal } from '@/components/media/MediaDetailModal'
import { MangaDetailModal } from '@/components/media/MangaDetailModal'
import { useSettingsStore } from '@/store/settingsStore'
import { filterNsfwContent } from '@/utils/nsfw-filter'
import type { SearchResult } from '@/types/extension'
import { isMobile } from '@/utils/platform'
import { MobileSearch } from './MobileSearch'

// Extended result with media type
interface GlobalSearchResult extends SearchResult {
  mediaType: 'anime' | 'manga'
}

interface SpotlightSearchProps {
  isOpen: boolean
  onClose: () => void
}

export function SpotlightSearch(props: SpotlightSearchProps) {
  return isMobile() ? <MobileSearch {...props} /> : <DesktopSpotlightSearch {...props} />
}

function DesktopSpotlightSearch({ isOpen, onClose }: SpotlightSearchProps) {
  const nsfwFilter = useSettingsStore((state) => state.nsfwFilter)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<GlobalSearchResult[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [selectedMedia, setSelectedMedia] = useState<GlobalSearchResult | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)

  // Focus input when modal opens and handle global Escape key
  useEffect(() => {
    if (isOpen) {
      // Small delay to ensure modal is rendered
      setTimeout(() => {
        inputRef.current?.focus()
      }, 50)

      // Global Escape key handler to prevent fullscreen exit
      const handleGlobalKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          onClose()
        }
      }

      // Use capture phase to intercept before browser handles it
      document.addEventListener('keydown', handleGlobalKeyDown, true)

      return () => {
        document.removeEventListener('keydown', handleGlobalKeyDown, true)
      }
    } else {
      // Reset state when closing
      setQuery('')
      setResults([])
      setSelectedIndex(0)
    }
  }, [isOpen, onClose])

  // Debounced global search (anime + manga) via Jikan API
  useEffect(() => {
    if (!query.trim()) {
      setResults([])
      setLoading(false)
      return
    }

    setLoading(true)
    const timer = setTimeout(async () => {
      try {
        // Search both anime and manga in parallel via Jikan
        // nsfwFilter=true means "hide adult", so sfw should be nsfwFilter
        // allSettled: one source failing (manga has no fallback when Jikan
        // is down) must not blank the other's results.
        const [animeSettled, mangaSettled] = await Promise.allSettled([
          jikanSearchAnime(query, 1, nsfwFilter),
          jikanSearchManga(query, 1, nsfwFilter),
        ])
        if (animeSettled.status === 'rejected' && mangaSettled.status === 'rejected') {
          throw animeSettled.reason
        }
        const empty = { results: [], has_next_page: false }
        const animeResults = animeSettled.status === 'fulfilled' ? animeSettled.value : empty
        const mangaResults = mangaSettled.status === 'fulfilled' ? mangaSettled.value : empty

        // Filter NSFW content on frontend as well
        // Filter NSFW using both genres and title keywords
        const filteredAnime = filterNsfwContent(
          animeResults.results,
          (item) => item.genres,
          nsfwFilter,
          (item) => item.title
        )
        const filteredManga = filterNsfwContent(
          mangaResults.results,
          (item) => item.genres,
          nsfwFilter,
          (item) => item.title
        )

        // Tag results with their media type
        const taggedAnime: GlobalSearchResult[] = filteredAnime.slice(0, 5).map((r) => ({
          ...r,
          mediaType: 'anime' as const,
        }))
        const taggedManga: GlobalSearchResult[] = filteredManga.slice(0, 5).map((r) => ({
          ...r,
          mediaType: 'manga' as const,
        }))

        // Interleave results (anime, manga, anime, manga...) for variety
        const combined: GlobalSearchResult[] = []
        const maxLen = Math.max(taggedAnime.length, taggedManga.length)
        for (let i = 0; i < maxLen; i++) {
          if (i < taggedAnime.length) combined.push(taggedAnime[i])
          if (i < taggedManga.length) combined.push(taggedManga[i])
        }

        // Limit to 10 results total
        setResults(combined.slice(0, 10))
        setSelectedIndex(0)
      } catch (err) {
        console.error('Search failed:', err)
        setResults([])
      } finally {
        setLoading(false)
      }
    }, 300)

    return () => clearTimeout(timer)
  }, [query, nsfwFilter])

  const handleSelectResult = (result: GlobalSearchResult) => {
    setSelectedMedia(result)
    // Close spotlight immediately when selecting a result
    onClose()
  }

  // Handle keyboard navigation
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault()
          setSelectedIndex((prev) => (prev < results.length - 1 ? prev + 1 : prev))
          break
        case 'ArrowUp':
          e.preventDefault()
          setSelectedIndex((prev) => (prev > 0 ? prev - 1 : prev))
          break
        case 'Enter':
          e.preventDefault()
          if (results[selectedIndex]) {
            setSelectedMedia(results[selectedIndex])
            onClose()
          }
          break
        case 'Escape':
          e.preventDefault()
          onClose()
          break
      }
    },
    [results, selectedIndex, onClose]
  )

  // Scroll selected item into view
  useEffect(() => {
    const selectedElement = resultsRef.current?.children[selectedIndex] as HTMLElement
    if (selectedElement) {
      selectedElement.scrollIntoView({ block: 'nearest' })
    }
  }, [selectedIndex])

  const handleCloseMediaModal = () => {
    setSelectedMedia(null)
  }

  return (
    <>
      {/* Spotlight Search UI - only shown when isOpen */}
      {isOpen && (
        <>
          {/* Backdrop */}
          <div className="fixed inset-0 z-[100] bg-[rgba(21,21,26,.55)]" onClick={onClose} />

          {/* Spotlight Modal */}
          <div className="fixed inset-0 z-[101] flex items-start justify-center pt-[15vh] px-4">
            <div
              role="dialog"
              aria-label="Search"
              className="w-full max-w-full sm:max-w-2xl bg-sheet text-ink border border-ink overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Search Input */}
              <div className="relative flex items-center border-b border-rule">
                <Search className="absolute left-4 text-ink-3" size={20} />
                <input
                  ref={inputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Search anime & manga..."
                  aria-label="Search anime & manga"
                  role="combobox"
                  aria-expanded={results.length > 0}
                  aria-controls="spotlight-results"
                  aria-activedescendant={
                    results.length > 0 ? `spotlight-option-${selectedIndex}` : undefined
                  }
                  className="w-full pl-12 pr-14 py-4 bg-transparent font-display text-[22px] text-ink placeholder:text-ink-3 focus:outline-none"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                />
                {loading ? (
                  <Loader2 className="absolute right-4 text-cobalt animate-spin" size={20} />
                ) : query ? (
                  <button
                    onClick={() => setQuery('')}
                    aria-label="Clear search"
                    className="absolute right-1 w-11 h-11 grid place-items-center text-ink"
                  >
                    <X size={20} />
                  </button>
                ) : (
                  <kbd className="absolute right-4 px-1.5 py-0.5 text-[11px] font-mono text-ink-3 border border-rule">
                    ESC
                  </kbd>
                )}
              </div>

              {/* Results */}
              {query && (
                <div className="max-h-[50vh] overflow-y-auto">
                  {results.length > 0 ? (
                    <div
                      ref={resultsRef}
                      id="spotlight-results"
                      role="listbox"
                      aria-label="Results"
                    >
                      {results.map((result, index) => (
                        <button
                          key={`${result.mediaType}-${result.id}`}
                          id={`spotlight-option-${index}`}
                          onClick={() => handleSelectResult(result)}
                          onMouseEnter={() => setSelectedIndex(index)}
                          role="option"
                          aria-selected={index === selectedIndex}
                          className={`w-full flex items-center gap-4 px-4 py-2.5 text-left border-b border-rule ${
                            index === selectedIndex
                              ? 'bg-[var(--color-current)] shadow-[inset_3px_0_0_var(--color-cobalt)]'
                              : 'hover:bg-hover'
                          }`}
                        >
                          {/* Thumbnail */}
                          <div className="relative flex-shrink-0">
                            {result.cover_url ? (
                              <img
                                src={result.cover_url}
                                alt={result.title}
                                className="w-10 h-[54px] object-cover"
                              />
                            ) : (
                              <div className="w-10 h-[54px] bg-raised flex items-center justify-center">
                                {result.mediaType === 'anime' ? (
                                  <Tv size={20} className="text-[var(--color-text-muted)]" />
                                ) : (
                                  <BookOpen size={20} className="text-[var(--color-text-muted)]" />
                                )}
                              </div>
                            )}
                            {/* Media type badge */}
                          </div>

                          {/* Info */}
                          <div className="flex-1 min-w-0">
                            <h3 className="font-display text-[17px] font-bold text-ink truncate">
                              {result.title}
                            </h3>
                            <div className="flex items-center gap-3 mt-0.5 text-xs text-ink-3">
                              <span
                                className="px-1 border border-ink text-[10px] font-bold text-ink"
                                aria-label={result.mediaType === 'anime' ? 'Anime' : 'Manga'}
                              >
                                {result.mediaType === 'anime' ? 'A' : 'M'}
                              </span>
                              {result.year && <span>{result.year}</span>}
                              {result.rating && (
                                <span className="flex items-center gap-1">
                                  <Star size={12} className="fill-current" />
                                  {result.rating.toFixed(1)}
                                </span>
                              )}
                              {result.status && (
                                <span
                                  className={`${
                                    result.status.toLowerCase() === 'ongoing' ? 'text-green' : ''
                                  }`}
                                >
                                  {result.status}
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Arrow indicator */}
                          <ChevronRight
                            size={20}
                            className={`flex-shrink-0 ${
                              index === selectedIndex ? 'text-cobalt' : 'text-ink-3'
                            }`}
                          />
                        </button>
                      ))}
                    </div>
                  ) : !loading ? (
                    <div className="py-10 text-center font-display italic text-[17px] text-ink-2">
                      <p>No results found for "{query}"</p>
                    </div>
                  ) : null}
                </div>
              )}

              {/* Empty State / Hint */}
              {!query && (
                <div className="py-8 text-center">
                  <p className="font-display italic text-[17px] text-ink-2">
                    Start typing to search anime & manga
                  </p>
                  <div className="mt-3 flex items-center justify-center gap-4 text-xs text-ink-3">
                    <span className="flex items-center gap-1">
                      <kbd className="px-1.5 py-0.5 font-mono border border-rule">↑↓</kbd>
                      Navigate
                    </span>
                    <span className="flex items-center gap-1">
                      <kbd className="px-1.5 py-0.5 font-mono border border-rule">Enter</kbd>
                      Select
                    </span>
                    <span className="flex items-center gap-1">
                      <kbd className="px-1.5 py-0.5 font-mono border border-rule">Esc</kbd>
                      Close
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Media Detail Modal - rendered outside spotlight so it persists after spotlight closes */}
      {selectedMedia && selectedMedia.mediaType === 'anime' && (
        <MediaDetailModal
          media={selectedMedia}
          isOpen={true}
          onClose={handleCloseMediaModal}
          onMediaChange={(media) =>
            setSelectedMedia(media ? { ...media, mediaType: 'anime' } : null)
          }
        />
      )}

      {/* Manga Detail Modal */}
      {selectedMedia && selectedMedia.mediaType === 'manga' && (
        <MangaDetailModal manga={selectedMedia} onClose={handleCloseMediaModal} />
      )}
    </>
  )
}
