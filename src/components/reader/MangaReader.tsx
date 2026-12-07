/**
 * MangaReader - Main manga reader component
 *
 * Features:
 * - 4 reading modes: single, double, vertical, webtoon
 * - Keyboard navigation
 * - Touch/click navigation
 * - Progress tracking
 * - Chapter navigation
 */

import { useState, useEffect, useCallback, useRef } from 'react'
import { ChevronRight, ChevronLeft, Hand, Info, Loader2, WifiOff, ZoomIn } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useReaderStore } from '@/store/readerStore'
import { incognitoLatch } from '@/store/incognitoStore'
import { saveReadingProgress } from '@/utils/tauri-commands'
import { useMediaStatusContext } from '@/contexts/MediaStatusContext'
import type { ChapterImage, Chapter } from '@/types/extension'
import { useProxiedImage } from '@/hooks/useProxiedImage'
import { useMobileLayout } from '@/hooks/useMobileLayout'
import { preloadImage, clearProxyImageCache } from '@/utils/proxyImageCache'

import { PageView } from './PageView'
import { VerticalScrollView } from './VerticalScrollView'
import { ReaderControls } from './ReaderControls'
import { ReaderSettings } from './ReaderSettings'
import { MobileChapterSheet, MobileReaderSettings } from './MobileReaderSheets'
import { ChapterList } from './ChapterList'
import {
  chapterSwipe,
  DOUBLE_TAP_MS,
  FIT,
  isDoubleTap,
  isTap,
  panView,
  pinchView,
  readerTapAction,
  settleView,
  TAP_SLOP,
  touchGesture,
  type ChapterSwipe,
  type ZoomView,
} from './readerTap'
import { tapZone } from '@/hooks/usePlayerGestures'

/** Taps on these never toggle the chrome or turn pages. */
const NO_TAP = 'button, a, input, select, textarea, [role="dialog"], [data-reader-chrome]'

/** Sub-component for double-page mode images that proxies remote URLs */
function DoublePageImage({
  image,
  fitMode,
  zoom,
}: {
  image: ChapterImage
  fitMode: string
  zoom: number
}) {
  const { src, loading, error } = useProxiedImage(image.url)

  if (loading) {
    return (
      <div
        className="h-full flex items-center justify-center"
        style={{ width: 'calc(50vw - 1rem)' }}
      >
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (error || !src) return null

  return (
    <div className="h-full flex items-center justify-center">
      <img
        src={src}
        alt={`Page ${image.page}`}
        className="select-none"
        style={{
          maxHeight: fitMode === 'original' ? 'none' : '100%',
          maxWidth: fitMode === 'original' ? 'none' : 'calc(50vw - 1rem)',
          width: fitMode === 'width' ? 'calc(50vw - 1rem)' : 'auto',
          height: fitMode === 'height' ? '100%' : 'auto',
          objectFit: 'contain' as const,
          transform: `scale(${zoom})`,
          transformOrigin: 'center',
        }}
        draggable={false}
      />
    </div>
  )
}

interface MangaReaderProps {
  images: ChapterImage[]
  mangaId?: string
  chapterId?: string
  mangaTitle?: string
  chapterTitle?: string
  currentChapter?: number
  hasNextChapter?: boolean
  hasPreviousChapter?: boolean
  chapters?: Chapter[]
  onNextChapter?: () => void
  /** Chapter is being read from downloaded files (phone shows a badge). */
  offline?: boolean
  onPreviousChapter?: () => void
  onChapterSelect?: (chapterId: string) => void
  onGoBack?: () => void
  initialPage?: number
  readChapters?: Set<string>
}

export function MangaReader({
  images,
  mangaId,
  chapterId,
  mangaTitle,
  chapterTitle,
  currentChapter,
  hasNextChapter = false,
  hasPreviousChapter = false,
  chapters = [],
  onNextChapter,
  offline,
  onPreviousChapter,
  onChapterSelect,
  onGoBack,
  initialPage = 1,
  readChapters = new Set(),
}: MangaReaderProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const hideControlsTimeoutRef = useRef<ReturnType<typeof setTimeout>>()
  const { refresh: refreshMediaStatus } = useMediaStatusContext()
  const { isMobile: mobile, isLandscape } = useMobileLayout()
  const [retryKey, setRetryKey] = useState(0)

  // Refs for unmount save (to avoid stale closures)
  const mangaIdRef = useRef(mangaId)
  const chapterIdRef = useRef(chapterId)
  const currentChapterRef = useRef(currentChapter)
  const currentPageRef = useRef(1)
  const totalPagesRef = useRef(0)
  const markReadThresholdRef = useRef(80)

  const {
    currentPage,
    totalPages,
    isFullscreen,
    showControls,
    settings,
    setCurrentPage,
    nextPage,
    previousPage,
    setTotalPages,
    setFullscreen,
    setShowControls,
  } = useReaderStore()

  // Keep refs updated with latest values (for unmount cleanup)
  useEffect(() => {
    mangaIdRef.current = mangaId
    chapterIdRef.current = chapterId
    currentChapterRef.current = currentChapter
  }, [mangaId, chapterId, currentChapter])

  useEffect(() => {
    currentPageRef.current = currentPage
    totalPagesRef.current = totalPages
    markReadThresholdRef.current = settings.markReadThreshold
  }, [currentPage, totalPages, settings.markReadThreshold])

  const [settingsOpen, setSettingsOpen] = useState(false)
  const [chapterListOpen, setChapterListOpen] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [isBookmarked, setIsBookmarked] = useState(false)
  // Phone: first-open tap-zone legend (mock "Tap zones"), remembered in localStorage
  const [showZones, setShowZones] = useState(() => {
    try {
      return !localStorage.getItem('reader.zonesSeen')
    } catch {
      return false
    }
  })
  const [showResume, setShowResume] = useState(initialPage > 1)
  useEffect(() => {
    if (!showResume) return
    const t = setTimeout(() => setShowResume(false), 5000)
    return () => clearTimeout(t)
  }, [showResume])

  // Check if we can navigate to adjacent chapters (use props passed from parent)
  const canGoToPreviousChapter = !!(onPreviousChapter && hasPreviousChapter)
  const canGoToNextChapter = !!(onNextChapter && hasNextChapter)
  const nextChapterInfo = chapters[chapters.findIndex((c) => c.id === chapterId) + 1]

  // Wrapper for next page that handles chapter boundary
  const handleNextPage = useCallback(() => {
    if (currentPage >= totalPages) {
      // At the last page - go to next chapter if available
      if (canGoToNextChapter && onNextChapter) {
        onNextChapter()
      }
      // Otherwise do nothing (stay on last page)
    } else {
      nextPage()
    }
  }, [currentPage, totalPages, canGoToNextChapter, onNextChapter, nextPage])

  // Wrapper for previous page that handles chapter boundary
  const handlePreviousPage = useCallback(() => {
    if (currentPage <= 1) {
      // At the first page - go to previous chapter if available
      if (canGoToPreviousChapter && onPreviousChapter) {
        onPreviousChapter()
      }
      // Otherwise do nothing (stay on first page)
    } else {
      previousPage()
    }
  }, [currentPage, canGoToPreviousChapter, onPreviousChapter, previousPage])

  // Fullscreen handling - defined before keyboard effect that uses it
  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen()
      setFullscreen(true)
    } else {
      document.exitFullscreen()
      setFullscreen(false)
    }
  }, [setFullscreen])

  // Initialize reader state
  useEffect(() => {
    setTotalPages(images.length)
    setCurrentPage(initialPage)
    setIsLoading(false)
  }, [images, initialPage, setTotalPages, setCurrentPage])

  // Track if we've marked this chapter as completed (to avoid multiple refreshes)
  const [wasMarkedComplete, setWasMarkedComplete] = useState(false)

  // Reset completion tracking when chapter changes
  useEffect(() => {
    setWasMarkedComplete(false)
  }, [chapterId])

  // Per chapter: a save from an incognito stretch (debounced or on unmount) never lands after it is off.
  const incognitoRef = useRef<{ seen: () => boolean }>({ seen: () => false })
  useEffect(() => {
    const latch = incognitoLatch()
    incognitoRef.current = latch
    return latch.stop
  }, [chapterId])

  // Save reading progress when page changes
  useEffect(() => {
    // Check for undefined/null explicitly (not !currentChapter, which would be true for chapter 0)
    if (!mangaId || !chapterId || currentChapter === undefined || currentChapter === null) return
    if (totalPages === 0) return // Don't save if no pages loaded yet

    const isCompleted = currentPage >= totalPages * (settings.markReadThreshold / 100)

    const saveProgress = async () => {
      try {
        await saveReadingProgress(
          mangaId,
          chapterId,
          currentChapter,
          currentPage,
          totalPages,
          isCompleted,
          incognitoRef.current.seen()
        )

        // Refresh media status when chapter is marked as completed (only once per chapter)
        if (isCompleted && !wasMarkedComplete) {
          setWasMarkedComplete(true)
          refreshMediaStatus()
        }
      } catch (error) {
        console.error('Failed to save reading progress:', error)
      }
    }

    // Debounce save to avoid too many writes
    const timeoutId = setTimeout(saveProgress, 500) // Reduced to 500ms for faster saves
    return () => clearTimeout(timeoutId)
  }, [
    mangaId,
    chapterId,
    currentChapter,
    currentPage,
    totalPages,
    settings.markReadThreshold,
    wasMarkedComplete,
    refreshMediaStatus,
  ])

  // Save progress immediately when component unmounts
  useEffect(() => {
    return () => {
      // On unmount, try to save progress immediately using refs (avoids stale closures)
      const mId = mangaIdRef.current
      const cId = chapterIdRef.current
      const cChapter = currentChapterRef.current
      const cPage = currentPageRef.current
      const tPages = totalPagesRef.current
      const threshold = markReadThresholdRef.current

      if (mId && cId && cChapter !== undefined && cChapter !== null && tPages > 0) {
        saveReadingProgress(
          mId,
          cId,
          cChapter,
          cPage,
          tPages,
          cPage >= tPages * (threshold / 100),
          incognitoRef.current.seen()
        ).catch((err) => console.error('Failed to save reading progress on unmount:', err))
      }

      // Refresh media status when leaving reader so badges update
      refreshMediaStatus()
    }
  }, [refreshMediaStatus]) // Include refreshMediaStatus in deps

  // On mobile, double only works in landscape
  const effectiveReadingMode = mobile
    ? settings.readingMode === 'double' && !isLandscape
      ? 'single'
      : settings.readingMode
    : settings.readingMode

  // Check if current mode is vertical scroll (webtoon or vertical)
  const isVerticalScrollMode =
    effectiveReadingMode === 'vertical' || effectiveReadingMode === 'webtoon'

  // Phone pinch zoom: a transform on the layer that holds the pages, so the chrome never zooms.
  // The webview's own pinch stays blocked (main.tsx); this layer owns two-finger touches instead.
  const zoomLayerRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<ZoomView>(FIT)
  const [zoomScale, setZoomScale] = useState(1)
  const applyView = useCallback((v: ZoomView, animate = false) => {
    viewRef.current = v
    const el = zoomLayerRef.current
    if (!el) return
    el.style.transition = animate ? 'transform 150ms ease-out' : ''
    el.style.transform = v.s === 1 ? '' : `translate(${v.x}px, ${v.y}px) scale(${v.s})`
  }, [])
  const resetZoom = useCallback(
    (animate = false) => {
      if (viewRef.current.s !== 1) applyView(FIT, animate)
      setZoomScale(1)
    },
    [applyView]
  )
  // New page, chapter or mode starts at fit. Scroll modes change page while scrolling, so not there.
  const zoomResetPage = isVerticalScrollMode ? 0 : currentPage
  useEffect(() => resetZoom(), [chapterId, effectiveReadingMode, zoomResetPage, resetZoom])

  useEffect(() => {
    if (!mobile) return
    const container = containerRef.current
    if (!container) return
    let g:
      | { kind: 'pinch'; v0: ZoomView; m0: { x: number; y: number }; d0: number }
      | { kind: 'pan'; x: number; y: number }
      | null = null
    const local = (t: Touch) => {
      const r = container.getBoundingClientRect()
      return { x: t.clientX - r.left, y: t.clientY - r.top }
    }
    const pinchOf = (e: TouchEvent) => {
      const a = local(e.touches[0])
      const b = local(e.touches[1])
      return { m: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, d: Math.hypot(a.x - b.x, a.y - b.y) }
    }
    // (Re)start from whatever fingers are down, so lifting one finger of a pinch keeps panning.
    const begin = (e: TouchEvent) => {
      const kind = touchGesture(e.touches.length, viewRef.current.s > 1)
      if (kind === 'pinch') {
        const { m, d } = pinchOf(e)
        g = d > 0 ? { kind, v0: viewRef.current, m0: m, d0: d } : null
      } else if (kind === 'pan') {
        g = { kind, ...local(e.touches[0]) }
      } else g = null
    }
    const onTouchStart = (e: TouchEvent) => {
      if (e.target instanceof Element && e.target.closest(NO_TAP)) return void (g = null)
      zoomLayerRef.current?.style.removeProperty('transition')
      begin(e)
    }
    const onTouchMove = (e: TouchEvent) => {
      const el = zoomLayerRef.current
      if (!g || !el) return
      e.preventDefault() // no native scroll or swipe under a pinch/pan
      const w = el.offsetWidth
      const h = el.offsetHeight
      if (g.kind === 'pinch' && e.touches.length >= 2) {
        const { m, d } = pinchOf(e)
        applyView(pinchView(g.v0, g.m0, g.d0, m, d, w, h))
      } else if (g.kind === 'pan' && e.touches.length === 1) {
        const p = local(e.touches[0])
        const { view, restY } = panView(viewRef.current, p.x - g.x, p.y - g.y, w, h)
        g = { kind: 'pan', ...p }
        applyView(view)
        // Scroll modes: past the top/bottom of the zoomed viewport, scroll the pages instead.
        const scroller = el.querySelector<HTMLElement>('[data-reader-scroll]')
        if (restY && scroller) scroller.scrollBy({ top: -restY / view.s, behavior: 'instant' })
      }
    }
    const onTouchEnd = (e: TouchEvent) => {
      if (!g) return
      if (e.touches.length === 0) {
        const v = settleView(viewRef.current)
        if (v !== viewRef.current) applyView(v, true)
        setZoomScale(viewRef.current.s)
        g = null
      } else begin(e)
    }
    container.addEventListener('touchstart', onTouchStart, { passive: true })
    container.addEventListener('touchmove', onTouchMove, { passive: false })
    container.addEventListener('touchend', onTouchEnd, { passive: true })
    container.addEventListener('touchcancel', onTouchEnd, { passive: true })
    return () => {
      container.removeEventListener('touchstart', onTouchStart)
      container.removeEventListener('touchmove', onTouchMove)
      container.removeEventListener('touchend', onTouchEnd)
      container.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [mobile, applyView])

  // Clear image preload cache when chapter changes
  useEffect(() => {
    clearProxyImageCache()
  }, [chapterId])

  // Preload upcoming pages ahead of current position (all reading modes)
  useEffect(() => {
    if (images.length === 0) return

    const pagesToPreload: string[] = []
    const count = settings.preloadPages

    for (let i = 1; i <= count; i++) {
      const targetPage = currentPage + i
      const img = images.find((im) => im.page === targetPage) || images[targetPage - 1]
      if (img?.url) pagesToPreload.push(img.url)
    }

    // Fire-and-forget preload
    console.log(
      `[MangaReader] preloading ${pagesToPreload.length} pages ahead of page ${currentPage}`
    )
    pagesToPreload.forEach((url) => {
      preloadImage(url).catch(() => {})
    })
  }, [currentPage, images, settings.preloadPages])

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't handle if settings or chapter list is open
      if (settingsOpen || chapterListOpen) {
        if (e.key === 'Escape') {
          setSettingsOpen(false)
          setChapterListOpen(false)
        }
        return
      }

      switch (e.key) {
        case 'ArrowLeft':
          // In vertical/webtoon mode, don't intercept arrow keys - let browser handle scroll
          if (isVerticalScrollMode) break
          if (settings.readingDirection === 'rtl') {
            handleNextPage()
          } else {
            handlePreviousPage()
          }
          break
        case 'ArrowRight':
          // In vertical/webtoon mode, don't intercept arrow keys - let browser handle scroll
          if (isVerticalScrollMode) break
          if (settings.readingDirection === 'rtl') {
            handlePreviousPage()
          } else {
            handleNextPage()
          }
          break
        case 'ArrowUp':
          // In vertical/webtoon mode, don't intercept arrow keys - let browser handle scroll
          if (isVerticalScrollMode) break
          handlePreviousPage()
          break
        case 'ArrowDown':
          // In vertical/webtoon mode, don't intercept arrow keys - let browser handle scroll
          if (isVerticalScrollMode) break
          handleNextPage()
          break
        case 'PageUp':
        case 'Home':
          setCurrentPage(1)
          break
        case 'PageDown':
        case 'End':
          setCurrentPage(totalPages)
          break
        case 'f':
        case 'F':
          toggleFullscreen()
          break
        case 'm':
        case 'M': {
          // Cycle through reading modes
          const modes = ['single', 'double', 'vertical', 'webtoon'] as const
          const currentIndex = modes.indexOf(settings.readingMode)
          const nextMode = modes[(currentIndex + 1) % modes.length]
          useReaderStore.getState().setReadingMode(nextMode)
          break
        }
        case 'n':
        case 'N':
          if (canGoToNextChapter && onNextChapter) {
            onNextChapter()
          }
          break
        case 'p':
        case 'P':
          if (canGoToPreviousChapter && onPreviousChapter) {
            onPreviousChapter()
          }
          break
        case 'Escape':
          if (isFullscreen) {
            toggleFullscreen()
          } else {
            onGoBack?.()
          }
          break
        case ' ':
          e.preventDefault()
          setShowControls(!showControls)
          break
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    settings.readingDirection,
    settings.readingMode,
    settingsOpen,
    chapterListOpen,
    showControls,
    isFullscreen,
    totalPages,
    canGoToNextChapter,
    canGoToPreviousChapter,
    handleNextPage,
    handlePreviousPage,
    setCurrentPage,
    setShowControls,
    onNextChapter,
    onPreviousChapter,
    onGoBack,
    toggleFullscreen,
    isVerticalScrollMode,
  ])

  // Swipe gesture navigation for mobile (horizontal swipe = page turn)
  useEffect(() => {
    if (!mobile || isVerticalScrollMode) return
    const container = containerRef.current
    if (!container) return

    let startX = 0
    // A pinch, or a pan of a zoomed page, is never a page turn.
    let skip = false
    const onTouchStart = (e: TouchEvent) => {
      startX = e.touches[0].clientX
      skip = touchGesture(e.touches.length, viewRef.current.s > 1) !== null
    }
    const onTouchEnd = (e: TouchEvent) => {
      if (skip || e.touches.length > 0) return
      if (!useReaderStore.getState().settings.swipeToNavigate) return
      const deltaX = e.changedTouches[0].clientX - startX
      if (Math.abs(deltaX) < 50) return // ignore small swipes
      if (settings.readingDirection === 'rtl') {
        if (deltaX > 0) {
          handleNextPage()
        } else {
          handlePreviousPage()
        }
      } else {
        if (deltaX < 0) {
          handleNextPage()
        } else {
          handlePreviousPage()
        }
      }
    }

    container.addEventListener('touchstart', onTouchStart, { passive: true })
    container.addEventListener('touchend', onTouchEnd, { passive: true })
    return () => {
      container.removeEventListener('touchstart', onTouchStart)
      container.removeEventListener('touchend', onTouchEnd)
    }
  }, [mobile, isVerticalScrollMode, settings.readingDirection, handleNextPage, handlePreviousPage])

  // Auto-hide controls
  const resetControlsTimer = useCallback(() => {
    if (hideControlsTimeoutRef.current) {
      clearTimeout(hideControlsTimeoutRef.current)
    }
    setShowControls(true)
    hideControlsTimeoutRef.current = setTimeout(() => {
      if (!settingsOpen && !chapterListOpen) {
        setShowControls(false)
      }
    }, 3000)
  }, [settingsOpen, chapterListOpen, setShowControls])

  // A real mouse moving shows controls. Pointer type, not mousemove: WebKit fires compat
  // mousemove on every touch tap, which re-showed the chrome a tap had just hidden.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const handlePointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') resetControlsTimer()
    }
    container.addEventListener('pointermove', handlePointerMove)

    return () => {
      container.removeEventListener('pointermove', handlePointerMove)
      if (hideControlsTimeoutRef.current) {
        clearTimeout(hideControlsTimeoutRef.current)
      }
    }
  }, [resetControlsTimer])

  // Scrolling or swiping the pages hides the chrome; remember when content last scrolled so the
  // tap that stops momentum is not taken as a toggle.
  const lastScrollAtRef = useRef(0)
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let start: { x: number; y: number } | null = null
    const inChrome = (t: EventTarget | null) => t instanceof Element && !!t.closest(NO_TAP)
    const hide = () => {
      if (useReaderStore.getState().showControls) setShowControls(false)
    }
    const onTouchStart = (e: TouchEvent) => {
      start =
        e.touches.length === 1 && !inChrome(e.target)
          ? { x: e.touches[0].clientX, y: e.touches[0].clientY }
          : null
    }
    const onTouchMove = (e: TouchEvent) => {
      if (!start || e.touches.length !== 1) return
      const t = e.touches[0]
      if (Math.hypot(t.clientX - start.x, t.clientY - start.y) >= TAP_SLOP) {
        start = null
        hide()
      }
    }
    const onWheel = (e: WheelEvent) => {
      if (!inChrome(e.target)) hide()
    }
    const onScroll = () => {
      lastScrollAtRef.current = performance.now()
    }
    container.addEventListener('touchstart', onTouchStart, { passive: true })
    container.addEventListener('touchmove', onTouchMove, { passive: true })
    container.addEventListener('wheel', onWheel, { passive: true })
    container.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => {
      container.removeEventListener('touchstart', onTouchStart)
      container.removeEventListener('touchmove', onTouchMove)
      container.removeEventListener('wheel', onWheel)
      container.removeEventListener('scroll', onScroll, { capture: true })
    }
  }, [setShowControls])

  // Scroll modes: a deliberate one-finger horizontal swipe changes the chapter. Touch events only
  // fire for fingers and pens, so a trackpad two-finger swipe never counts.
  const chapterNavRef = useRef({
    canGoToNextChapter,
    canGoToPreviousChapter,
    onNextChapter,
    onPreviousChapter,
  })
  useEffect(() => {
    chapterNavRef.current = {
      canGoToNextChapter,
      canGoToPreviousChapter,
      onNextChapter,
      onPreviousChapter,
    }
  }, [canGoToNextChapter, canGoToPreviousChapter, onNextChapter, onPreviousChapter])
  const swipeLabelRef = useRef<HTMLDivElement>(null)
  const [swipeHint, setSwipeHint] = useState<ChapterSwipe | null>(null)
  useEffect(() => {
    if (!isVerticalScrollMode) return
    const container = containerRef.current
    if (!container) return
    let start: { x: number; y: number; t: number; left: number; top: number } | null = null
    let hint: ChapterSwipe | null = null
    const show = (h: ChapterSwipe | null) => {
      if (h !== hint) setSwipeHint((hint = h))
    }
    const classify = (t: Touch) => {
      if (!start) return null
      const { swipeToNavigate, readingDirection } = useReaderStore.getState().settings
      return chapterSwipe(
        {
          startX: start.x,
          dx: t.clientX - start.x,
          dy: t.clientY - start.y,
          ms: performance.now() - start.t,
        },
        { enabled: swipeToNavigate, rtl: readingDirection === 'rtl' }
      )
    }
    const reset = () => {
      start = null
      show(null)
    }
    const onTouchStart = (e: TouchEvent) => {
      if (
        touchGesture(e.touches.length, viewRef.current.s > 1) !== null ||
        (e.target instanceof Element && e.target.closest(NO_TAP))
      )
        return reset()
      const t = e.touches[0]
      const r = container.getBoundingClientRect()
      start = { x: t.clientX, y: t.clientY, t: performance.now(), left: r.left, top: r.top }
    }
    const onTouchMove = (e: TouchEvent) => {
      if (!start) return
      if (e.touches.length !== 1) return reset() // pinch
      const t = e.touches[0]
      const h = classify(t)
      const el = swipeLabelRef.current
      if (el && h)
        el.style.transform = `translate(${t.clientX - start.left}px, ${t.clientY - start.top}px)`
      show(h)
    }
    const onTouchEnd = (e: TouchEvent) => {
      const h = e.touches.length === 0 ? classify(e.changedTouches[0]) : null
      reset()
      const nav = chapterNavRef.current
      if (h === 'next' && nav.canGoToNextChapter) nav.onNextChapter?.()
      else if (h === 'previous' && nav.canGoToPreviousChapter) nav.onPreviousChapter?.()
    }
    container.addEventListener('touchstart', onTouchStart, { passive: true })
    container.addEventListener('touchmove', onTouchMove, { passive: true })
    container.addEventListener('touchend', onTouchEnd, { passive: true })
    container.addEventListener('touchcancel', reset, { passive: true })
    return () => {
      container.removeEventListener('touchstart', onTouchStart)
      container.removeEventListener('touchmove', onTouchMove)
      container.removeEventListener('touchend', onTouchEnd)
      container.removeEventListener('touchcancel', reset)
      setSwipeHint(null)
    }
  }, [isVerticalScrollMode])
  const swipeBlocked =
    (swipeHint === 'next' && !canGoToNextChapter) ||
    (swipeHint === 'previous' && !canGoToPreviousChapter)

  // Sync fullscreen state with document
  useEffect(() => {
    const handleFullscreenChange = () => {
      setFullscreen(!!document.fullscreenElement)
    }
    document.addEventListener('fullscreenchange', handleFullscreenChange)
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange)
  }, [setFullscreen])

  // One tap path for every mode: tell taps from scrolls/drags, then toggle or turn the page.
  const pressRef = useRef<{ x: number; y: number; t: number } | null>(null)
  const lastTapRef = useRef<{ x: number; y: number; t: number } | null>(null)
  // Zoomed: a tap's chrome toggle waits out the double-tap window, so a double tap only resets
  // the zoom instead of flashing the chrome off and on.
  const pendingToggleRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (pendingToggleRef.current) clearTimeout(pendingToggleRef.current)
  }, [])
  const toggleControls = () => {
    if (hideControlsTimeoutRef.current) clearTimeout(hideControlsTimeoutRef.current)
    setShowControls(!useReaderStore.getState().showControls)
  }
  const handlePointerDown = (e: React.PointerEvent) => {
    pressRef.current =
      e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY, t: performance.now() } : null
  }
  const handlePointerUp = (e: React.PointerEvent) => {
    const press = pressRef.current
    pressRef.current = null
    if (!press || settingsOpen || chapterListOpen) return
    if (e.target instanceof Element && e.target.closest(NO_TAP)) return
    const now = performance.now()
    if (
      !isTap(e.clientX - press.x, e.clientY - press.y, now - press.t, now - lastScrollAtRef.current)
    )
      return
    const zoomed = viewRef.current.s > 1
    const tap = { x: e.clientX, y: e.clientY, t: now }
    const prevTap = lastTapRef.current
    lastTapRef.current = tap
    if (zoomed) {
      if (pendingToggleRef.current && isDoubleTap(prevTap, tap)) {
        clearTimeout(pendingToggleRef.current)
        pendingToggleRef.current = null
        lastTapRef.current = null
        resetZoom(true)
        return
      }
      if (pendingToggleRef.current) clearTimeout(pendingToggleRef.current)
      pendingToggleRef.current = setTimeout(() => {
        pendingToggleRef.current = null
        toggleControls()
      }, DOUBLE_TAP_MS)
      return
    }
    const rect = e.currentTarget.getBoundingClientRect()
    const action = readerTapAction(tapZone(e.clientX - rect.left, rect.width), {
      scrollMode: isVerticalScrollMode,
      tapToNavigate: settings.tapToNavigate,
      rtl: settings.readingDirection === 'rtl',
    })
    if (action === 'toggleControls') toggleControls()
    else if (action === 'next') handleNextPage()
    else handlePreviousPage()
  }

  // Auto-advance to next chapter
  useEffect(() => {
    if (
      settings.autoAdvanceChapter &&
      currentPage >= totalPages &&
      canGoToNextChapter &&
      onNextChapter
    ) {
      // Add a small delay before advancing
      const timeoutId = setTimeout(() => {
        onNextChapter()
      }, 1500)
      return () => clearTimeout(timeoutId)
    }
  }, [currentPage, totalPages, settings.autoAdvanceChapter, onNextChapter, canGoToNextChapter])

  // Render current reading mode
  const renderContent = () => {
    if (isLoading || images.length === 0) {
      return (
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
        </div>
      )
    }

    const currentImage = images.find((img) => img.page === currentPage) || images[currentPage - 1]

    switch (effectiveReadingMode) {
      case 'vertical':
      case 'webtoon':
        return (
          <VerticalScrollView
            images={images}
            fitMode={settings.fitMode}
            zoom={settings.zoom}
            onPageChange={setCurrentPage}
            initialPage={initialPage} // Use the original initial page, not the updating currentPage
            preloadCount={settings.preloadPages}
            gap={settings.readingMode === 'webtoon' ? 0 : 8}
            className="flex-1"
          />
        )

      case 'double': {
        // Show two pages side by side
        const leftPage =
          settings.readingDirection === 'rtl'
            ? images.find((img) => img.page === currentPage + 1)
            : currentImage
        const rightPage =
          settings.readingDirection === 'rtl'
            ? currentImage
            : images.find((img) => img.page === currentPage + 1)

        return (
          <div
            className={cn(
              mobile
                ? 'flex-1 flex items-center justify-center'
                : 'flex-1 flex items-center justify-center gap-2 p-2',
              settings.fitMode === 'original' ? 'overflow-auto' : 'overflow-hidden'
            )}
          >
            {leftPage && (
              <DoublePageImage image={leftPage} fitMode={settings.fitMode} zoom={settings.zoom} />
            )}
            {rightPage && (
              <DoublePageImage image={rightPage} fitMode={settings.fitMode} zoom={settings.zoom} />
            )}
          </div>
        )
      }

      case 'single':
      default:
        return (
          <PageView
            key={`${currentPage}-${retryKey}`}
            onRetry={() => setRetryKey((k) => k + 1)}
            imageUrl={currentImage?.url || ''}
            pageNumber={currentPage}
            totalPages={totalPages}
            fitMode={settings.fitMode}
            zoom={settings.zoom}
            showPageNumber={settings.showPageNumbers && !showControls}
            className="flex-1"
          />
        )
    }
  }

  return (
    <div
      ref={containerRef}
      className={cn('relative w-full h-full flex flex-col overflow-hidden', 'select-none')}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => (pressRef.current = null)}
      style={{
        backgroundColor: settings.backgroundColor,
        filter: `brightness(${settings.brightness})`,
      }}
    >
      {/* Main content, inside the pinch-zoom layer */}
      <div
        ref={zoomLayerRef}
        className="flex min-h-0 w-full flex-1 flex-col"
        style={{ transformOrigin: '0 0' }}
      >
        {renderContent()}
      </div>

      {/* Chapter-swipe label that follows the finger once a swipe would count */}
      {isVerticalScrollMode && (
        <div
          ref={swipeLabelRef}
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute left-0 top-0 z-[160] transition-opacity duration-100',
            swipeHint ? 'opacity-100' : 'opacity-0'
          )}
        >
          <div
            className={cn(
              'whitespace-nowrap rounded-full border border-[var(--color-ink-3)] bg-[var(--color-sheet)] px-3 py-1.5 text-[13px] font-semibold',
              swipeBlocked
                ? 'text-[var(--color-text-secondary)]'
                : 'text-[var(--color-text-primary)]',
              swipeHint === 'previous'
                ? '-translate-x-[calc(100%+16px)] -translate-y-1/2'
                : 'translate-x-4 -translate-y-1/2'
            )}
          >
            {swipeHint === 'next'
              ? swipeBlocked
                ? 'Last chapter'
                : 'Next chapter ›'
              : swipeHint === 'previous'
                ? swipeBlocked
                  ? 'First chapter'
                  : '‹ Previous chapter'
                : null}
          </div>
        </div>
      )}

      {mobile && offline && showControls && (
        <div
          className="pointer-events-none absolute inset-x-3 z-[150] flex items-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-hover)] px-3 py-2 text-[13px] text-[var(--color-text-primary)]"
          style={{ top: 'calc(var(--sat) + 64px)' }}
        >
          <WifiOff size={16} className="shrink-0 text-[var(--color-warn)]" aria-hidden="true" />
          You are offline. Reading from downloaded content.
        </div>
      )}

      {/* Tap-zone legend (phone, first open; mock "Tap zones") */}
      {mobile && showZones && !isVerticalScrollMode && totalPages > 0 && (
        <button
          type="button"
          aria-label="Dismiss tap zone legend"
          onClick={() => {
            setShowZones(false)
            try {
              localStorage.setItem('reader.zonesSeen', '1')
            } catch {
              /* private mode: just hide for this session */
            }
          }}
          className="absolute inset-0 z-[250] grid grid-cols-[30fr_40fr_30fr] text-center text-[13px] font-semibold text-[var(--color-text-primary)]"
        >
          {(() => {
            const rtl = settings.readingDirection === 'rtl'
            const zone = (cls: string, Icon: typeof Hand, label: string, pos: string) => (
              <div className={`flex flex-col items-center justify-center gap-2 px-1 ${cls}`}>
                <Icon size={24} aria-hidden="true" />
                {label}
                <small className="text-[11.5px] font-medium text-[var(--color-text-secondary)]">
                  {pos}
                </small>
              </div>
            )
            return (
              <>
                {zone('bg-black/45', ChevronLeft, rtl ? 'Next' : 'Previous', 'left 30%')}
                {zone(
                  'border-x border-dashed border-[var(--color-ink-3)] bg-black/35',
                  Hand,
                  'Show / hide controls',
                  'centre 40%'
                )}
                {zone('bg-black/45', ChevronRight, rtl ? 'Previous' : 'Next', 'right 30%')}
              </>
            )
          })()}
        </button>
      )}

      {/* Zoom tag (phone) */}
      {mobile && showControls && Math.abs(settings.zoom * zoomScale - 1) > 0.01 && (
        <div
          className="absolute left-3 z-[150] inline-flex items-center gap-1.5 rounded-full bg-black/70 px-2.5 py-[5px] text-[13px] font-semibold text-white"
          style={{ top: 'calc(var(--sat) + 70px)' }}
        >
          <ZoomIn size={14} aria-hidden="true" />
          {Math.round(settings.zoom * zoomScale * 100)}%
        </div>
      )}

      {/* Double-page pill with both pages (phone; chrome hidden) */}
      {mobile && effectiveReadingMode === 'double' && !showControls && totalPages > 0 && (
        <div className="pointer-events-none absolute bottom-2.5 left-1/2 z-10 -translate-x-1/2 rounded-full bg-black/70 px-3 py-1 text-sm font-medium text-white">
          {currentPage < totalPages ? `${currentPage}–${currentPage + 1}` : currentPage} /{' '}
          {totalPages}
        </div>
      )}

      {/* Resume toast (phone; mock "Resuming toast") */}
      {mobile && showResume && !showZones && (
        <div
          role="status"
          className="absolute inset-x-3 z-[150] flex items-center gap-2.5 rounded-[var(--radius-lg)] border border-[var(--color-ink-3)] bg-[#2b2b2b] px-3.5 py-3 text-[13.5px] shadow-md"
          style={{ bottom: 'calc(var(--sab) + 60px)' }}
        >
          <Info size={18} className="shrink-0 text-[var(--color-info)]" aria-hidden="true" />
          <div className="text-[var(--color-text-secondary)]">
            <b className="block font-semibold text-white">Resuming Reading</b>
            Resuming from page {initialPage}
          </div>
          <button
            type="button"
            className="ml-auto min-h-9 px-1.5 font-semibold text-[var(--color-accent-light)]"
            onClick={() => {
              setCurrentPage(1)
              setShowResume(false)
            }}
          >
            Start over
          </button>
        </div>
      )}

      {/* End-of-chapter card (phone; mock reader.html "End of chapter") */}
      {mobile &&
        !isVerticalScrollMode &&
        totalPages > 0 &&
        currentPage >= totalPages &&
        !showControls && (
          <div className="absolute inset-x-4 bottom-6 z-10 rounded-2xl bg-black/85 p-4 text-white">
            {canGoToNextChapter && nextChapterInfo ? (
              <>
                <div className="text-xs uppercase tracking-wide text-white/50">
                  You finished Ch. {currentChapter}
                </div>
                <h3 className="mt-1 font-display text-lg font-bold">
                  Next: Ch. {nextChapterInfo.number}
                </h3>
                <div className="text-xs text-white/60">
                  {[nextChapterInfo.title, nextChapterInfo.releaseDate].filter(Boolean).join(' · ')}
                </div>
                <div className="mt-2 text-xs text-white/50">
                  Marks Ch. {currentChapter} read ({settings.markReadThreshold}% passed)
                </div>
                <button
                  type="button"
                  onClick={() => onNextChapter?.()}
                  className="mt-3 flex min-h-[48px] w-full items-center justify-center gap-1 rounded-xl bg-[var(--color-accent-primary)] text-sm font-semibold text-on-accent"
                >
                  Read Ch. {nextChapterInfo.number}
                  <ChevronRight size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => setShowControls(true)}
                  className="mt-2 min-h-[48px] w-full rounded-xl border border-white/20 text-sm font-semibold"
                >
                  Stay on this page
                </button>
              </>
            ) : (
              <>
                <div className="text-xs uppercase tracking-wide text-white/50">
                  Ch. {currentChapter} · last available
                </div>
                <h3 className="mt-1 font-display text-lg font-bold">You are all caught up</h3>
                <div className="text-xs text-white/60">
                  New chapters appear in your Library as they release.
                </div>
                <button
                  type="button"
                  onClick={() => onGoBack?.()}
                  className="mt-3 min-h-[48px] w-full rounded-xl border border-white/20 text-sm font-semibold"
                >
                  Back to details
                </button>
              </>
            )}
          </div>
        )}

      {/* Controls overlay */}
      {showControls && (
        <ReaderControls
          currentPage={currentPage}
          totalPages={totalPages}
          onPageChange={setCurrentPage}
          onPreviousPage={previousPage}
          onNextPage={nextPage}
          currentChapterNumber={currentChapter}
          chapterTitle={chapterTitle}
          mangaTitle={mangaTitle}
          hasNextChapter={hasNextChapter}
          hasPreviousChapter={hasPreviousChapter}
          onNextChapter={() => onNextChapter?.()}
          onPreviousChapter={() => onPreviousChapter?.()}
          isFullscreen={isFullscreen}
          isBookmarked={isBookmarked}
          onToggleFullscreen={toggleFullscreen}
          onToggleBookmark={() => setIsBookmarked(!isBookmarked)}
          onOpenSettings={() => {
            setSettingsOpen(true)
            setShowControls(true)
          }}
          onOpenChapterList={() => {
            setChapterListOpen(true)
            setShowControls(true)
          }}
          onGoBack={() => onGoBack?.()}
          offline={offline}
          landscape={isLandscape}
          readingMode={settings.readingMode}
          onReadingModeChange={(mode) => useReaderStore.getState().setReadingMode(mode)}
          showControls={showControls}
        />
      )}

      {/* Settings panel */}
      {mobile ? (
        <>
          <MobileReaderSettings isOpen={settingsOpen} onClose={() => setSettingsOpen(false)} />
          <MobileChapterSheet
            mediaId={mangaId ?? ''}
            isOpen={chapterListOpen}
            onClose={() => setChapterListOpen(false)}
            chapters={chapters}
            currentChapterId={chapterId}
            readChapters={readChapters}
            onSelect={(id) => {
              onChapterSelect?.(id)
              setChapterListOpen(false)
            }}
          />
        </>
      ) : (
        <>
          <ReaderSettings isOpen={settingsOpen} onClose={() => setSettingsOpen(false)} />

          {/* Chapter list */}
          <ChapterList
            chapters={chapters}
            currentChapterId={chapterId}
            currentChapterNumber={currentChapter}
            onChapterSelect={(id) => {
              onChapterSelect?.(id)
              setChapterListOpen(false)
            }}
            onClose={() => setChapterListOpen(false)}
            isOpen={chapterListOpen}
            readChapters={readChapters}
          />
        </>
      )}

      {/* Progress hairline along the bottom edge (mock "Show progress bar"); never catches taps */}
      {settings.showProgressBar && totalPages > 0 && (
        <div className="pointer-events-none fixed bottom-0 left-0 right-0 h-[2px] z-[999]">
          <div
            className="h-full bg-cobalt transition-[width] duration-[60ms] linear"
            style={{ width: `${(currentPage / totalPages) * 100}%` }}
          />
        </div>
      )}
    </div>
  )
}
