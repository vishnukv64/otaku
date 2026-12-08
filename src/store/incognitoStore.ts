/**
 * Incognito: while on, nothing watched or read is recorded (Rust `AppState.incognito`
 * is the backstop). Session-only and per-device: never persisted, off on every launch.
 * Progress from the session lives only in these maps, so resume still works until it is
 * turned off; turning it off drops them (nothing is back-filled).
 */
import { create } from 'zustand'
import { invoke } from '@tauri-apps/api/core'
import type { ReadingHistory, WatchHistory } from '@/utils/tauri-commands'

interface IncognitoStore {
  on: boolean
  /** Session-only watch progress, by episode id */
  watch: Map<string, WatchHistory>
  /** Session-only reading progress, by chapter id */
  reading: Map<string, ReadingHistory>
  /** The one-time "downloads are kept" note was shown this incognito session */
  downloadNoted: boolean
  setIncognito: (on: boolean) => Promise<void>
}

export const useIncognitoStore = create<IncognitoStore>((set) => ({
  on: false,
  watch: new Map(),
  reading: new Map(),
  downloadNoted: false,
  setIncognito: async (on) => {
    await invoke('set_incognito', { on })
    set(on ? { on } : { on, watch: new Map(), reading: new Map(), downloadNoted: false })
  },
}))

// A webview reload keeps the Rust flag (it lives as long as the process): start from it.
Promise.resolve()
  .then(() => invoke<boolean>('get_incognito'))
  .then((on) => on === true && useIncognitoStore.setState({ on }))
  .catch(() => {})

export const isIncognito = () => useIncognitoStore.getState().on

/**
 * Latch for saves scheduled now but run later (pause, unmount, beforeunload):
 * `seen()` stays true once incognito was on at any point since the call, so a
 * position from an incognito stretch never lands in history after it is turned off.
 */
export function incognitoLatch() {
  let seen = isIncognito()
  const stop = useIncognitoStore.subscribe((s) => {
    seen ||= s.on
  })
  return { seen: () => seen, stop }
}
