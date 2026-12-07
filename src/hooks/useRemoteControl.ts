/**
 * Phone-as-remote, Mac side: act on `sync://remote` and report what plays.
 * Pure parts live in utils/remote.ts.
 */
import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { listen } from '@tauri-apps/api/event'
import { useNavigate } from '@tanstack/react-router'
import { syncSend, type PresenceData } from '@/utils/sync-commands'
import { handoffSearch, presenceDue } from '@/utils/remote'
import { isMobile } from '@/utils/platform'
import { useSyncEnabled } from '@/store/syncStore'

const send = (data: PresenceData | null) => syncSend('presence', data).catch(() => 0)

/** Calls `onRemote.current(payload)` for every remote command from a paired phone. */
export function useRemoteControl(onRemote: RefObject<(msg: unknown) => void>): void {
  useEffect(() => {
    let live = true
    let off: (() => void) | undefined
    listen('sync://remote', (e) => onRemote.current?.(e.payload))
      .then((fn) => (live ? (off = fn) : fn()))
      .catch(() => {})
    return () => {
      live = false
      off?.()
    }
  }, [onRemote])
}

/** Mac: a phone's "Play on Mac" opens the player at that episode and position. Mount once at the root. */
export function useHandoffListener(): void {
  const navigate = useNavigate()
  const on = useSyncEnabled()
  useEffect(() => {
    if (isMobile() || !on) return
    let live = true
    let off: (() => void) | undefined
    listen<{ data: unknown }>('sync://handoff', (e) => {
      const search = handoffSearch(e.payload?.data)
      if (search) void navigate({ to: '/watch', search })
    })
      .then((fn) => (live ? (off = fn) : fn()))
      .catch(() => {})
    return () => {
      live = false
      off?.()
    }
  }, [navigate, on])
}

/**
 * Broadcasts `presence` to paired devices: at once when it changes in a way
 * that matters, about once a second while playing, a heartbeat while paused,
 * and `null` on unmount.
 */
export function usePresenceSender(playing: PresenceData | null): void {
  // Sync off: nothing to tell, so nothing goes over IPC every second.
  const on = useSyncEnabled()
  const presence = on ? playing : null
  const latest = useRef(presence)
  const sent = useRef<{ data: PresenceData | null; at: number }>({ data: null, at: 0 })

  const tick = useCallback(() => {
    const next = latest.current
    const now = Date.now()
    if (!next) {
      if (sent.current.data) {
        sent.current = { data: null, at: now }
        void send(null)
      }
      return
    }
    if (!presenceDue(sent.current.data, next, now - sent.current.at)) return
    sent.current = { data: next, at: now }
    void send(next)
  }, [])

  // Changes go out as they happen; the interval covers throttle and heartbeat.
  useEffect(() => {
    latest.current = presence
    tick()
  }, [presence, tick])
  useEffect(() => {
    const id = setInterval(tick, 500)
    return () => {
      clearInterval(id)
      if (sent.current.data) void send(null)
    }
  }, [tick])
}
