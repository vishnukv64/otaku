/**
 * Tap handling for the manga reader: tells a tap from a scroll/drag and maps it to an action.
 */
import type { TapZone } from '@/hooks/usePlayerGestures'

/** Max finger travel (px) and press length (ms) that still count as a tap. */
export const TAP_SLOP = 10
export const TAP_MAX_MS = 350
/** A tap this soon after the content scrolled only stops momentum; it is not a tap. */
export const SCROLL_SETTLE_MS = 250

export function isTap(dx: number, dy: number, pressMs: number, sinceScrollMs: number): boolean {
  return Math.hypot(dx, dy) < TAP_SLOP && pressMs <= TAP_MAX_MS && sinceScrollMs >= SCROLL_SETTLE_MS
}

export type ReaderTapAction = 'toggleControls' | 'next' | 'previous'

/** Scroll modes and the centre zone toggle the chrome; sides turn pages when enabled. (A zoomed page never turns: MangaReader handles its taps first.) */
export function readerTapAction(
  zone: TapZone,
  opts: { scrollMode: boolean; tapToNavigate: boolean; rtl: boolean }
): ReaderTapAction {
  if (opts.scrollMode || !opts.tapToNavigate || zone === 'center')
    return 'toggleControls'
  return (zone === 'left') !== opts.rtl ? 'previous' : 'next'
}

/** A chapter swipe (scroll modes) must travel this far, mostly sideways, this fast. */
export const SWIPE_MIN_DX = 80
export const SWIPE_MAX_MS = 600
/** Touches starting this close to the left edge belong to the iOS back-swipe. */
export const SWIPE_EDGE = 20

export type ChapterSwipe = 'next' | 'previous'

/** Classify a one-finger drag as a chapter swipe: left = next, right = previous, RTL swaps. */
export function chapterSwipe(
  s: { startX: number; dx: number; dy: number; ms: number },
  opts: { enabled: boolean; rtl: boolean }
): ChapterSwipe | null {
  if (!opts.enabled || s.startX < SWIPE_EDGE || s.ms > SWIPE_MAX_MS) return null
  if (Math.abs(s.dx) < SWIPE_MIN_DX || Math.abs(s.dx) <= 2 * Math.abs(s.dy)) return null
  return s.dx < 0 !== opts.rtl ? 'next' : 'previous'
}

/**
 * Who owns a touch: two fingers pinch, one finger pans a zoomed page. null leaves it to the
 * native scroll, the chapter/page swipe and the tap path, which all stay out while zoomed.
 */
export function touchGesture(touches: number, zoomed: boolean): 'pinch' | 'pan' | null {
  if (touches >= 2) return 'pinch'
  return touches === 1 && zoomed ? 'pan' : null
}

/** Pinch zoom of the reader viewport: scale s, then translate (x, y), origin top-left. */
export interface ZoomView {
  s: number
  x: number
  y: number
}
export const FIT: ZoomView = { s: 1, x: 0, y: 0 }
export const MAX_ZOOM = 4
/** A pinch that ends this close to fit snaps back to it. */
export const ZOOM_SNAP = 1.05

type Pt = { x: number; y: number }

/** Keep 1 ≤ s ≤ MAX_ZOOM and the scaled page covering the w×h viewport (no gaps at the edges). */
export function clampView(v: ZoomView, w: number, h: number): ZoomView {
  const s = Math.min(MAX_ZOOM, Math.max(1, v.s))
  return {
    s,
    x: Math.min(0, Math.max(w * (1 - s), v.x)),
    y: Math.min(0, Math.max(h * (1 - s), v.y)),
  }
}

/** Scale by d/d0 around the start midpoint m0, and follow the midpoint as it moves to m. */
export function pinchView(
  start: ZoomView,
  m0: Pt,
  d0: number,
  m: Pt,
  d: number,
  w: number,
  h: number
): ZoomView {
  const s = Math.min(MAX_ZOOM, Math.max(1, (start.s * d) / d0))
  const k = s / start.s
  return clampView({ s, x: m.x - (m0.x - start.x) * k, y: m.y - (m0.y - start.y) * k }, w, h)
}

/** Pan a zoomed view; restY is the vertical move the edge clamp swallowed (scroll modes scroll it). */
export function panView(
  v: ZoomView,
  dx: number,
  dy: number,
  w: number,
  h: number
): { view: ZoomView; restY: number } {
  const view = clampView({ s: v.s, x: v.x + dx, y: v.y + dy }, w, h)
  return { view, restY: v.y + dy - view.y }
}

export const settleView = (v: ZoomView): ZoomView => (v.s < ZOOM_SNAP ? FIT : v)

export const DOUBLE_TAP_MS = 300

/** Second tap within DOUBLE_TAP_MS and 30 px of the first. */
export function isDoubleTap(prev: (Pt & { t: number }) | null, cur: Pt & { t: number }): boolean {
  return !!prev && cur.t - prev.t <= DOUBLE_TAP_MS && Math.hypot(cur.x - prev.x, cur.y - prev.y) <= 30
}
