import { describe, expect, it } from 'vitest'
import {
  chapterSwipe,
  clampView,
  FIT,
  isDoubleTap,
  isTap,
  MAX_ZOOM,
  panView,
  pinchView,
  readerTapAction,
  settleView,
  touchGesture,
} from './readerTap'

describe('reader tap', () => {
  it('counts only short, still presses after scrolling settled', () => {
    expect(isTap(2, 3, 120, 10_000)).toBe(true)
    expect(isTap(0, 12, 120, 10_000)).toBe(false) // drag/scroll
    expect(isTap(8, 8, 120, 10_000)).toBe(false) // diagonal travel past the slop
    expect(isTap(0, 0, 600, 10_000)).toBe(false) // long press
    expect(isTap(0, 0, 80, 100)).toBe(false) // tap that stops momentum scroll
  })

  it('toggles the chrome anywhere in scroll modes', () => {
    const o = { scrollMode: true, tapToNavigate: true, rtl: false }
    expect(readerTapAction('left', o)).toBe('toggleControls')
    expect(readerTapAction('center', o)).toBe('toggleControls')
    expect(readerTapAction('right', o)).toBe('toggleControls')
  })

  it('turns pages on the sides in paged modes, direction-aware', () => {
    const ltr = { scrollMode: false, tapToNavigate: true, rtl: false }
    expect(readerTapAction('left', ltr)).toBe('previous')
    expect(readerTapAction('right', ltr)).toBe('next')
    expect(readerTapAction('center', ltr)).toBe('toggleControls')
    const rtl = { ...ltr, rtl: true }
    expect(readerTapAction('left', rtl)).toBe('next')
    expect(readerTapAction('right', rtl)).toBe('previous')
    expect(readerTapAction('right', { ...ltr, tapToNavigate: false })).toBe('toggleControls')
  })

  it('only toggles the chrome while zoomed, never turns the page', () => {
    const z = { scrollMode: false, tapToNavigate: true, rtl: false, zoomed: true }
    expect(readerTapAction('left', z)).toBe('toggleControls')
    expect(readerTapAction('right', z)).toBe('toggleControls')
  })
})

describe('chapter swipe', () => {
  const on = { enabled: true, rtl: false }
  const s = (dx: number, dy = 0, ms = 250, startX = 200) => ({ startX, dx, dy, ms })

  it('left = next, right = previous', () => {
    expect(chapterSwipe(s(-120, 10), on)).toBe('next')
    expect(chapterSwipe(s(120, -10), on)).toBe('previous')
  })

  it('ignores scrolls, diagonals, short drags, slow drags and edge swipes', () => {
    expect(chapterSwipe(s(5, -300), on)).toBeNull() // vertical scroll
    expect(chapterSwipe(s(-120, 70), on)).toBeNull() // diagonal flick
    expect(chapterSwipe(s(-60, 0), on)).toBeNull() // short drag
    expect(chapterSwipe(s(-120, 0, 900), on)).toBeNull() // slow drag
    expect(chapterSwipe(s(150, 0, 250, 8), on)).toBeNull() // iOS back-swipe edge
  })

  it('swaps in RTL and is off when swipeToNavigate is off', () => {
    const rtl = { enabled: true, rtl: true }
    expect(chapterSwipe(s(-120), rtl)).toBe('previous')
    expect(chapterSwipe(s(120), rtl)).toBe('next')
    expect(chapterSwipe(s(-120), { enabled: false, rtl: false })).toBeNull()
  })
})

describe('pinch zoom', () => {
  const W = 400
  const H = 800

  it('classifies zoom vs pan vs swipe/tap', () => {
    expect(touchGesture(2, false)).toBe('pinch')
    expect(touchGesture(2, true)).toBe('pinch')
    expect(touchGesture(1, true)).toBe('pan') // zoomed drag pans, so no chapter swipe/page turn
    expect(touchGesture(1, false)).toBeNull() // fit: scroll, swipe and tap as before
    expect(touchGesture(0, true)).toBeNull()
  })

  it('scales around the pinch midpoint and clamps to [1, MAX_ZOOM]', () => {
    const m = { x: 100, y: 200 }
    const v = pinchView(FIT, m, 100, m, 200, W, H)
    expect(v).toEqual({ s: 2, x: -100, y: -200 }) // the point under the fingers stays put
    expect(pinchView(FIT, m, 100, m, 50, W, H)).toEqual(FIT) // never below fit
    expect(pinchView(FIT, m, 100, m, 1000, W, H).s).toBe(MAX_ZOOM)
  })

  it('pans within the page edges and hands vertical overflow back as restY', () => {
    const v = { s: 2, x: -100, y: -200 }
    expect(panView(v, 50, 20, W, H)).toEqual({ view: { s: 2, x: -50, y: -180 }, restY: 0 })
    expect(panView(v, 500, 0, W, H).view.x).toBe(0) // left edge
    expect(panView(v, -500, 0, W, H).view.x).toBe(-W) // right edge (w·(1−s))
    expect(panView(v, 0, 300, W, H)).toEqual({ view: { s: 2, x: -100, y: 0 }, restY: 100 })
    expect(clampView({ s: 1, x: -30, y: 40 }, W, H)).toEqual(FIT)
  })

  it('snaps a near-fit pinch back to fit; double tap is quick and close', () => {
    expect(settleView({ s: 1.03, x: -5, y: -5 })).toBe(FIT)
    const z = { s: 1.5, x: -10, y: -10 }
    expect(settleView(z)).toBe(z)
    const a = { x: 100, y: 100, t: 0 }
    expect(isDoubleTap(null, a)).toBe(false)
    expect(isDoubleTap(a, { x: 110, y: 105, t: 250 })).toBe(true)
    expect(isDoubleTap(a, { x: 110, y: 105, t: 400 })).toBe(false)
    expect(isDoubleTap(a, { x: 200, y: 100, t: 100 })).toBe(false)
  })
})
