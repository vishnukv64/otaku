import { describe, expect, it } from 'vitest'
import {
  buildPresence,
  fmtClock,
  handoffSearch,
  presenceDue,
  remoteOp,
  remoteScreen,
  type PresenceInput,
} from './remote'
import type { PresenceData } from './sync-commands'

const snap = { position: 100, duration: 1420, muted: false, skipEnd: null as number | null }

describe('remoteOp', () => {
  it('passes plain transport actions through', () => {
    for (const a of ['play', 'pause', 'toggle', 'next', 'prev', 'fullscreen'] as const) {
      expect(remoteOp({ action: a }, snap)).toEqual({ op: a })
    }
  })

  it('clamps absolute and relative seeks to the video', () => {
    expect(remoteOp({ action: 'seek', value: 600 }, snap)).toEqual({ op: 'seek', to: 600 })
    expect(remoteOp({ action: 'seek', value: 9999 }, snap)).toEqual({ op: 'seek', to: 1420 })
    expect(remoteOp({ action: 'seek-by', value: 10 }, snap)).toEqual({ op: 'seek', to: 110 })
    expect(remoteOp({ action: 'seek-by', value: -10 }, { ...snap, position: 4 })).toEqual({ op: 'seek', to: 0 })
    // Unknown duration: no upper clamp.
    expect(remoteOp({ action: 'seek', value: 50 }, { ...snap, duration: 0 })).toEqual({ op: 'seek', to: 50 })
  })

  it('skips intro only when a segment is active', () => {
    expect(remoteOp({ action: 'skip-intro' }, snap)).toBeNull()
    expect(remoteOp({ action: 'skip-intro' }, { ...snap, skipEnd: 112 })).toEqual({ op: 'seek', to: 112 })
  })

  it('clamps volume and toggles or sets mute', () => {
    expect(remoteOp({ action: 'volume', value: 1.7 }, snap)).toEqual({ op: 'volume', level: 1 })
    expect(remoteOp({ action: 'volume', value: 0.4 }, snap)).toEqual({ op: 'volume', level: 0.4 })
    expect(remoteOp({ action: 'mute' }, snap)).toEqual({ op: 'mute', muted: true })
    expect(remoteOp({ action: 'mute' }, { ...snap, muted: true })).toEqual({ op: 'mute', muted: false })
    expect(remoteOp({ action: 'mute', value: 0 }, snap)).toEqual({ op: 'mute', muted: false })
  })

  it('drops malformed messages', () => {
    expect(remoteOp(null, snap)).toBeNull()
    expect(remoteOp('play', snap)).toBeNull()
    expect(remoteOp({ action: 'explode' }, snap)).toBeNull()
    expect(remoteOp({ action: 'seek' }, snap)).toBeNull()
    expect(remoteOp({ action: 'seek', value: Number.NaN }, snap)).toBeNull()
    expect(remoteOp({ action: 'volume', value: '0.5' }, snap)).toBeNull()
  })
})

const input: PresenceInput = {
  title: 'Frieren',
  mediaId: '52991',
  episodeId: 'ep7',
  episodeNumber: 7,
  episodeTitle: 'Like a Hero',
  position: 662.345,
  duration: 1420.4,
  playing: true,
  volume: 0.6400001,
  muted: false,
  skipLabel: null,
}

describe('buildPresence', () => {
  it('builds the payload with rounded numbers', () => {
    expect(buildPresence(input)).toEqual({
      kind: 'anime',
      title: 'Frieren',
      mediaId: '52991',
      episodeId: 'ep7',
      episodeNumber: 7,
      episodeTitle: 'Like a Hero',
      poster: undefined,
      position: 662.3,
      duration: 1420,
      playing: true,
      volume: 0.64,
      muted: false,
      hasSkip: false,
      skipLabel: undefined,
    })
  })

  it('reports an active skip segment', () => {
    expect(buildPresence({ ...input, skipLabel: 'Skip intro' })).toMatchObject({ hasSkip: true, skipLabel: 'Skip intro' })
  })

  it('is null without a title or media id', () => {
    expect(buildPresence({ ...input, title: undefined })).toBeNull()
    expect(buildPresence({ ...input, mediaId: '' })).toBeNull()
  })

  it('treats an unknown duration as 0', () => {
    expect(buildPresence({ ...input, duration: Number.NaN })?.duration).toBe(0)
  })
})

describe('presenceDue', () => {
  const p = buildPresence(input) as PresenceData

  it('sends the first one', () => {
    expect(presenceDue(null, p, 0)).toBe(true)
  })

  it('throttles to about a second while playing', () => {
    expect(presenceDue(p, { ...p, position: p.position! + 0.25 }, 250)).toBe(false)
    expect(presenceDue(p, { ...p, position: p.position! + 1 }, 1000)).toBe(true)
  })

  it('sends at once on play/pause, episode, volume, mute and skip changes', () => {
    expect(presenceDue(p, { ...p, playing: false }, 10)).toBe(true)
    expect(presenceDue(p, { ...p, episodeId: 'ep8' }, 10)).toBe(true)
    expect(presenceDue(p, { ...p, volume: 0.5 }, 10)).toBe(true)
    expect(presenceDue(p, { ...p, muted: true }, 10)).toBe(true)
    expect(presenceDue(p, { ...p, hasSkip: true }, 10)).toBe(true)
  })

  it('sends at once on a seek', () => {
    expect(presenceDue(p, { ...p, position: 300 }, 200)).toBe(true)
  })

  it('only heartbeats while paused', () => {
    const paused = { ...p, playing: false }
    expect(presenceDue(paused, paused, 1000)).toBe(false)
    expect(presenceDue(paused, paused, 5000)).toBe(true)
  })
})

describe('remoteScreen', () => {
  const playing = { connected: true, presence: { title: 'Frieren', playing: true } }
  const none = { sendFailed: false, wasConnected: false }

  it('is offline with no Mac, or a Mac that was never connected', () => {
    expect(remoteScreen(undefined, none)).toBe('offline')
    expect(remoteScreen({ ...playing, connected: false }, none)).toBe('offline')
  })

  it('is reconnecting when the link drops or a send reached nobody', () => {
    expect(remoteScreen({ ...playing, connected: false }, { ...none, wasConnected: true })).toBe('reconnecting')
    expect(remoteScreen(playing, { ...none, sendFailed: true })).toBe('reconnecting')
  })

  it('is idle when connected with nothing playing', () => {
    expect(remoteScreen({ connected: true, presence: null }, none)).toBe('idle')
  })

  it('is playing when the Mac reports a title (paused included)', () => {
    expect(remoteScreen(playing, none)).toBe('playing')
    expect(remoteScreen({ connected: true, presence: { title: 'x', playing: false } }, none)).toBe('playing')
  })
})

describe('handoffSearch', () => {
  it('maps a handoff to the /watch search', () => {
    expect(handoffSearch({ mediaId: '52991', episodeId: 'ep7', position: 662.8 })).toEqual({
      malId: '52991',
      episodeId: 'ep7',
      t: 662,
    })
  })

  it('drops empty or bad episode and position', () => {
    expect(handoffSearch({ mediaId: '1', episodeId: '', position: 0 })).toEqual({ malId: '1', episodeId: undefined, t: undefined })
    expect(handoffSearch({ mediaId: '1', position: Number.NaN })?.t).toBeUndefined()
  })

  it('is null without a media id', () => {
    expect(handoffSearch(null)).toBeNull()
    expect(handoffSearch({ episodeId: 'x' })).toBeNull()
    expect(handoffSearch({ mediaId: 5 })).toBeNull()
  })
})

it('fmtClock', () => {
  expect(fmtClock(83)).toBe('1:23')
  expect(fmtClock(3725)).toBe('1:02:05')
  expect(fmtClock(-4)).toBe('0:00')
})
