import { describe, expect, it } from 'vitest'
import { isTap, readerTapAction } from './readerTap'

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
})
