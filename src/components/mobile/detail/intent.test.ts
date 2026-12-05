import { describe, expect, it } from 'vitest'
import { lastWatchedEpisodeId, requestDetailIntent, takeDetailIntent } from './intent'
import { playedAnimeId } from '@/utils/return-media'

describe('detail intent', () => {
  it('is taken only by the matching media, and survives the StrictMode re-run, not the next task', async () => {
    requestDetailIntent({ mediaId: '52991', selectEpisodes: true })
    expect(takeDetailIntent('21')).toBeNull()
    expect(takeDetailIntent('52991')).toEqual({ mediaId: '52991', selectEpisodes: true })
    expect(takeDetailIntent('52991')).toEqual({ mediaId: '52991', selectEpisodes: true })
    await new Promise((r) => setTimeout(r))
    expect(takeDetailIntent('52991')).toBeNull()
  })

  it('picks the episode watched last', () => {
    expect(lastWatchedEpisodeId([])).toBeNull()
    expect(
      lastWatchedEpisodeId([
        { episode_id: 'e1', last_watched: '2026-12-01T10:00:00Z' },
        { episode_id: 'e3', last_watched: '2026-12-05T09:00:00Z' },
        { episode_id: 'e2', last_watched: '2026-12-04T10:00:00Z' },
      ])
    ).toBe('e3')
  })
})

describe('playedAnimeId (back from the player)', () => {
  it('reads the anime only from a /watch location, number or string id', () => {
    expect(playedAnimeId({ pathname: '/watch', search: { malId: 21 } })).toBe('21')
    expect(playedAnimeId({ pathname: '/watch', search: { malId: '52991', episodeId: 'x' } })).toBe(
      '52991'
    )
    expect(playedAnimeId({ pathname: '/watch', search: {} })).toBeNull()
    expect(playedAnimeId({ pathname: '/read', search: { malId: 21 } })).toBeNull()
    expect(playedAnimeId({ pathname: '/', search: {} })).toBeNull()
    expect(playedAnimeId(undefined)).toBeNull()
  })
})
