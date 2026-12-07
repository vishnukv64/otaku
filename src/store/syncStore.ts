import { useEffect } from 'react'
import { create } from 'zustand'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import {
  syncEnabled,
  syncSetEnabled,
  syncStatus,
  type PresenceData,
  type SyncStatus,
} from '@/utils/sync-commands'

interface SyncStore {
  /** Pair & sync switch; null until loaded. Everything sync-related renders only when true. */
  enabled: boolean | null
  status: SyncStatus | null
  error: string | null
  loadEnabled: () => Promise<void>
  setEnabled: (on: boolean) => Promise<void>
  refresh: () => Promise<void>
  /** Subscribe to engine events; returns the unsubscribe. Call once from a mounted component. */
  watch: () => () => void
}

/** Patch one device's presence in place; the same status when nothing changed. */
export function withPresence(
  status: SyncStatus | null,
  fromId: string,
  data: PresenceData | null
): SyncStatus | null {
  if (!status || !status.devices.some((d) => d.id === fromId)) return status
  return {
    ...status,
    devices: status.devices.map((d) => (d.id === fromId ? { ...d, presence: data } : d)),
  }
}

export const useSyncStore = create<SyncStore>((set, get) => ({
  enabled: null,
  status: null,
  error: null,
  loadEnabled: async () => {
    try {
      set({ enabled: await syncEnabled() })
    } catch {
      set({ enabled: false })
    }
  },
  setEnabled: async (on) => {
    await syncSetEnabled(on)
    set({ enabled: on, status: null, error: null })
    if (on) await get().refresh()
  },
  refresh: async () => {
    // The engine is not running while sync is off: nothing to ask.
    if (!get().enabled) return
    try {
      set({ status: await syncStatus(), error: null })
    } catch (e) {
      set({ error: String(e) })
    }
  },
  watch: () => {
    void (get().enabled === null ? get().loadEnabled() : Promise.resolve()).then(() =>
      get().refresh()
    )
    let off: UnlistenFn[] = []
    let dead = false
    void Promise.all([
      ...['sync://status', 'sync://applied', 'sync://unpaired', 'sync://pair-state'].map((ev) =>
        listen(ev, () => void get().refresh())
      ),
      // Presence arrives about once a second while the Mac plays: patch, never refetch.
      listen<{ fromId: string; data: PresenceData | null }>('sync://presence', ({ payload }) =>
        set({ status: withPresence(get().status, payload.fromId, payload.data ?? null) })
      ),
    ]).then((fns) => {
      if (dead) fns.forEach((f) => f())
      else off = fns
    })
    const poll = setInterval(() => void get().refresh(), 15000)
    return () => {
      dead = true
      clearInterval(poll)
      off.forEach((f) => f())
    }
  },
}))

/** Pair & sync is switched on (false while unknown). Loads the setting once. */
export function useSyncEnabled(): boolean {
  const enabled = useSyncStore((s) => s.enabled)
  const load = useSyncStore((s) => s.loadEnabled)
  useEffect(() => {
    if (enabled === null) {
      loading ??= load().finally(() => (loading = null))
    }
  }, [enabled, load])
  return enabled === true
}

let loading: Promise<void> | null = null
