import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyTheme, cachedThemePref, isImmersivePath } from './useTheme'

function mockOsDark(dark: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: dark && q.includes('dark') }))
}

// The test runtime's global localStorage is not a usable Storage, so give each test a Map-backed one.
function mockStorage() {
  const m = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  })
}

describe('useTheme', () => {
  beforeEach(mockStorage)
  afterEach(() => {
    vi.unstubAllGlobals()
    delete document.documentElement.dataset.theme
  })

  it('applies explicit themes regardless of the OS', () => {
    mockOsDark(true)
    applyTheme('light')
    expect(document.documentElement.dataset.theme).toBe('light')
    mockOsDark(false)
    applyTheme('night')
    expect(document.documentElement.dataset.theme).toBe('night')
  })

  it('System follows the OS colour scheme', () => {
    mockOsDark(true)
    applyTheme('system')
    expect(document.documentElement.dataset.theme).toBe('night')
    mockOsDark(false)
    applyTheme('system')
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('caches the preference for first paint and defaults to System', () => {
    expect(cachedThemePref()).toBe('system')
    mockOsDark(false)
    applyTheme('night')
    expect(cachedThemePref()).toBe('night')
    localStorage.setItem('otaku-theme', 'garbage')
    expect(cachedThemePref()).toBe('system')
  })

  it('only the player and reader are immersive', () => {
    expect(isImmersivePath('/watch')).toBe(true)
    expect(isImmersivePath('/read')).toBe(true)
    expect(isImmersivePath('/')).toBe(false)
    expect(isImmersivePath('/watchlist')).toBe(false)
  })
})
