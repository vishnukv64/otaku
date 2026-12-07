/**
 * Phone-as-remote: the pure parts. The Mac player maps incoming `sync://remote`
 * messages to player ops (remoteOp) and reports what it plays (presenceDue);
 * the phone picks which remote screen to show (remoteScreen).
 */
import type { HandoffData, PresenceData, RemoteAction, SyncDevice } from './sync-commands'

export type PlayerOp =
  | { op: 'play' | 'pause' | 'toggle' | 'next' | 'prev' | 'fullscreen' }
  | { op: 'seek'; to: number }
  | { op: 'volume'; level: number }
  | { op: 'mute'; muted: boolean }

export interface PlayerSnapshot {
  position: number
  duration: number
  muted: boolean
  /** End of the AniSkip segment under the playhead, null when none. */
  skipEnd: number | null
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Map one `sync://remote` payload to a player op; null when it is malformed or a no-op. */
export function remoteOp(msg: unknown, s: PlayerSnapshot): PlayerOp | null {
  if (!msg || typeof msg !== 'object') return null
  const { action, value } = msg as { action?: RemoteAction; value?: unknown }
  const n = typeof value === 'number' && Number.isFinite(value) ? value : null
  const end = s.duration > 0 ? s.duration : Infinity
  switch (action) {
    case 'play':
    case 'pause':
    case 'toggle':
    case 'next':
    case 'prev':
    case 'fullscreen':
      return { op: action }
    case 'seek':
      return n === null ? null : { op: 'seek', to: clamp(n, 0, end) }
    case 'seek-by':
      return n === null ? null : { op: 'seek', to: clamp(s.position + n, 0, end) }
    case 'skip-intro':
      return s.skipEnd === null ? null : { op: 'seek', to: clamp(s.skipEnd, 0, end) }
    case 'volume':
      return n === null ? null : { op: 'volume', level: clamp(n, 0, 1) }
    case 'mute':
      return { op: 'mute', muted: n === null ? !s.muted : n !== 0 }
    default:
      return null
  }
}

export interface PresenceInput {
  title?: string
  mediaId?: string
  episodeId?: string
  episodeNumber?: number
  episodeTitle?: string
  poster?: string
  position: number
  duration: number
  playing: boolean
  volume: number
  muted: boolean
  skipLabel: string | null
  incognito?: boolean
}

/** The presence payload the Mac player sends; null when there is nothing to report. */
export function buildPresence(p: PresenceInput): PresenceData | null {
  if (!p.title || !p.mediaId) return null
  return {
    kind: 'anime',
    title: p.title,
    mediaId: p.mediaId,
    episodeId: p.episodeId,
    episodeNumber: p.episodeNumber,
    episodeTitle: p.episodeTitle,
    poster: p.poster,
    position: Math.round(p.position * 10) / 10,
    duration: Number.isFinite(p.duration) ? Math.round(p.duration) : 0,
    playing: p.playing,
    // Rounded so float noise from the volume slider never counts as a change.
    volume: Math.round(p.volume * 100) / 100,
    muted: p.muted,
    hasSkip: p.skipLabel !== null,
    skipLabel: p.skipLabel ?? undefined,
    ...(p.incognito && { incognito: true }),
  }
}

/** Heartbeat while paused, so a phone that connects late still learns the state. */
export const PRESENCE_IDLE_MS = 5000
/** Throttle while playing. */
export const PRESENCE_PLAYING_MS = 1000

/**
 * Should the player send `next` now, given what it last sent `sinceMs` ago?
 * Immediate on play/pause, episode, volume, skip or a seek; otherwise once a
 * second while playing and every few seconds while paused.
 */
export function presenceDue(prev: PresenceData | null, next: PresenceData, sinceMs: number): boolean {
  if (!prev) return true
  if (
    prev.playing !== next.playing ||
    prev.mediaId !== next.mediaId ||
    prev.episodeId !== next.episodeId ||
    prev.volume !== next.volume ||
    prev.muted !== next.muted ||
    prev.hasSkip !== next.hasSkip ||
    Boolean(prev.duration) !== Boolean(next.duration)
  )
    return true
  // A seek: the position moved more than playback alone explains.
  const expected = (prev.position ?? 0) + (prev.playing ? sinceMs / 1000 : 0)
  if (Math.abs((next.position ?? 0) - expected) > 2) return true
  return sinceMs >= (next.playing ? PRESENCE_PLAYING_MS : PRESENCE_IDLE_MS)
}

export type RemoteScreen = 'offline' | 'reconnecting' | 'idle' | 'playing'

/**
 * Which remote screen the phone shows.
 * - reconnecting: a send reached nobody, or the link dropped while the remote was open;
 *   the last known state stays on screen with the controls disabled.
 * - offline: the Mac was not connected when the remote opened.
 */
export function remoteScreen(
  mac: Pick<SyncDevice, 'connected' | 'presence'> | undefined,
  o: { sendFailed: boolean; wasConnected: boolean }
): RemoteScreen {
  if (!mac) return 'offline'
  if (!mac.connected) return o.wasConnected ? 'reconnecting' : 'offline'
  if (o.sendFailed) return 'reconnecting'
  return mac.presence?.title ? 'playing' : 'idle'
}

/** `/watch` search for a `sync://handoff` payload; null when it names no media. */
export function handoffSearch(data: unknown): { malId: string; episodeId?: string; t?: number } | null {
  if (!data || typeof data !== 'object') return null
  const { mediaId, episodeId, position } = data as Partial<HandoffData>
  if (typeof mediaId !== 'string' || !mediaId) return null
  return {
    malId: mediaId,
    episodeId: typeof episodeId === 'string' && episodeId ? episodeId : undefined,
    t: typeof position === 'number' && position > 0 && Number.isFinite(position) ? Math.floor(position) : undefined,
  }
}

/** 83 → "1:23", 3725 → "1:02:05". */
export function fmtClock(sec: number): string {
  const t = Math.max(0, Math.floor(sec || 0))
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const s = String(t % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}
