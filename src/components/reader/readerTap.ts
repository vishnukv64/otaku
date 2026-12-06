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

/** Scroll modes and the centre zone toggle the chrome; side zones turn pages when enabled. */
export function readerTapAction(
  zone: TapZone,
  opts: { scrollMode: boolean; tapToNavigate: boolean; rtl: boolean }
): ReaderTapAction {
  if (opts.scrollMode || !opts.tapToNavigate || zone === 'center') return 'toggleControls'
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
