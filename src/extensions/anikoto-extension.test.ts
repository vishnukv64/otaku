import { describe, expect, it, vi } from 'vitest'
import { createAnikotoExtension } from './anikoto-extension'

function loadExtension(code: string, fetchImpl: (url: string) => string) {
  return new Function('__fetch', '__log', `${code}; return extensionObject;`)(
    fetchImpl,
    vi.fn(),
  ) as {
    search: (query: string, page: number) => unknown
    getDetails: (id: string) => unknown
    getSources: (episodeId: string) => unknown
  }
}

describe('Anikoto extension', () => {
  it('maps search, details, and watch responses into Otaku extension shapes', () => {
    const fetchImpl = vi.fn((url: string) => {
      if (url.includes('/api/search?keyword=naruto')) {
        return JSON.stringify({
          status: 200,
          body: JSON.stringify({
            ok: true,
            data: {
              results: [{
                id: 'tip-1',
                slug: 'naruto-xyz',
                title: 'Naruto',
                image: 'https://img.test/naruto.jpg',
                type: 'TV',
                titleJp: 'Naruto JP',
                alternativeTitles: ['NARUTO'],
                episodes: { sub: 220, total: 220 },
                score: 8.1,
                date: '2002',
              }],
            },
          }),
        })
      }

      if (url.includes('/api/anime/naruto-xyz')) {
        return JSON.stringify({
          status: 200,
          body: JSON.stringify({
            ok: true,
            data: {
              id: 'anikoto-1',
              slug: 'naruto-xyz',
              title: 'Naruto',
              titleJp: 'Naruto JP',
              alternativeTitles: ['NARUTO'],
              image: 'https://img.test/naruto.jpg',
              synopsis: 'A ninja story.',
              type: 'TV',
              premiered: 'Fall 2002',
              status: 'Finished Airing',
              genres: ['Action'],
              malScore: 8.1,
              episodeCount: 220,
              episodes: {
                episodes: [
                  { number: '1', title: 'Enter Naruto', href: '/watch/naruto-xyz/ep-1' },
                  { number: '2', href: '/watch/naruto-xyz/ep-2' },
                ],
              },
            },
          }),
        })
      }

      if (url.includes('/api/watch/naruto-xyz?ep=1&stream=false')) {
        return JSON.stringify({
          status: 200,
          body: JSON.stringify({
            ok: true,
            data: {
              sources: [
                {
                  server: 'VidCloud-1',
                  type: 'sub',
                  m3u8: 'https://fxpy7.watching.onl/master.m3u8',
                  referer: 'https://vidwish.live/',
                  tracks: [{ file: 'https://subs.test/en.vtt', label: 'English' }],
                },
                {
                  server: 'HD-1',
                  type: 'sub',
                  m3u8: 'https://cdn.mewstream.buzz/master.m3u8',
                  referer: 'https://megaplay.buzz/',
                  tracks: [],
                },
              ],
            },
          }),
        })
      }

      throw new Error(`unexpected url: ${url}`)
    })

    const extension = loadExtension(createAnikotoExtension('https://anikoto-api.test'), fetchImpl)

    expect(extension.search('naruto', 1)).toEqual({
      results: [{
        id: 'naruto-xyz',
        title: 'Naruto',
        cover_url: 'https://img.test/naruto.jpg',
        year: 2002,
        rating: 8.1,
        available_episodes: 220,
        media_type: 'TV',
        genres: [],
        native_name: 'Naruto JP',
        title_synonyms: ['NARUTO'],
      }],
      has_next_page: false,
    })

    expect(extension.getDetails('naruto-xyz')).toMatchObject({
      id: 'naruto-xyz',
      title: 'Naruto',
      native_name: 'Naruto JP',
      title_synonyms: ['NARUTO'],
      cover_url: 'https://img.test/naruto.jpg',
      description: 'A ninja story.',
      genres: ['Action'],
      status: 'Finished Airing',
      year: 2002,
      rating: 8.1,
      episode_count: 220,
      episodes: [
        { id: 'naruto-xyz::1', number: 1, title: 'Enter Naruto' },
        { id: 'naruto-xyz::2', number: 2, title: 'Episode 2' },
      ],
    })

    expect(extension.getSources('naruto-xyz::1')).toEqual({
      sources: [{
        url: 'https://cdn.mewstream.buzz/master.m3u8',
        quality: 'Auto',
        type: 'hls',
        server: 'HD-1',
        referrer: 'https://megaplay.buzz/',
        audio_type: 'sub',
        subtitles: [],
      }, {
        url: 'https://fxpy7.watching.onl/master.m3u8',
        quality: 'Auto',
        type: 'hls',
        server: 'VidCloud-1',
        referrer: 'https://vidwish.live/',
        audio_type: 'sub',
        subtitles: [{
          url: 'https://subs.test/en.vtt',
          language: 'English',
          label: 'English',
        }],
      }],
      subtitles: [{
        url: 'https://subs.test/en.vtt',
        language: 'English',
        label: 'English',
      }],
    })
  })

  it('resolves megaplay embeds when the API leaves m3u8 empty', () => {
    // Captured from https://megaplay.buzz/stream/getSourcesNew?id=177685&s=tcdn (2026-09-15).
    const enc =
      'wdeBruh3qqn_i5wUNnyaPW3GxFWAz0PzUtHz-gGMUfWlow6swVhN5m3cAJZeINvPDKPna2iW-XimKVSP_RdRylzpto17nVks7eefQdcKsKSqcLgoOguYbZwuOL7j31-8LmICdNlsuP891OkYb-1MFtKky6ovUAUraVXmU2PQRRs'
    const encFile =
      'https://megap.akirax.buzz/611a1a4eb05e5e111d7e0ff2f7d7b3cd/b2da3714d94ec8b3e062f6e647f072cd/master.m3u8'

    const embed = (id: string, query = '') =>
      `https://megaplay.buzz/stream/s-2/${id}/sub${query}`

    const fetchImpl = vi.fn((url: string) => {
      if (url.includes('/api/watch/')) {
        return JSON.stringify({
          status: 200,
          body: JSON.stringify({
            ok: true,
            data: {
              sources: [
                { server: 'HD-1', type: 'sub', m3u8: '', url: embed('1001', '?s=bcdn') },
                { server: 'HD-2', type: 'sub', m3u8: '', url: embed('1002') },
                { server: 'HD-1', type: 'dub', m3u8: '', url: embed('1003') },
                { server: 'HD-2', type: 'dub', m3u8: '', url: embed('1004') },
                { server: 'HD-1', type: 'hsub', m3u8: '', url: embed('1005').replace('/stream/', '/videojs/stream/') },
                {
                  server: 'VidCloud-1',
                  type: 'sub',
                  m3u8: 'https://fxpy7.watching.onl/master.m3u8',
                  referer: 'https://vidwish.live/',
                  tracks: [],
                },
              ],
            },
          }),
        })
      }

      const embedMatch = url.match(/\/stream\/s-2\/(\d+)\//)
      if (embedMatch) {
        return JSON.stringify({ status: 200, body: `<div data-id="${embedMatch[1]}9"></div>` })
      }

      const sourcesMatch = url.match(/getSourcesNew\?id=(\d+)&s=([a-z]+)/)
      if (sourcesMatch) {
        const body = sourcesMatch[1] === '10019'
          ? { t: 1, enc, tracks: [{ file: 'https://subs.test/mp-en.vtt', label: 'English' }] }
          : {
              sources: [{ file: `https://cdn.test/${sourcesMatch[1]}-${sourcesMatch[2]}/master.m3u8` }],
              tracks: [],
            }
        return JSON.stringify({ status: 200, body: JSON.stringify(body) })
      }

      if (url.endsWith('master.m3u8')) {
        // HD-2 sub's tcdn host refuses, exactly like megaplay's nexabloom host does.
        return url.includes('10029-tcdn')
          ? JSON.stringify({ status: 403, body: 'forbidden' })
          : JSON.stringify({ status: 200, body: '#EXTM3U\nindex-f1.m3u8' })
      }

      throw new Error(`unexpected url: ${url}`)
    })

    const extension = loadExtension(createAnikotoExtension('https://anikoto-api.test'), fetchImpl)
    const result = extension.getSources('naruto-xyz::1') as {
      sources: Array<{ url: string; server: string; audio_type: string; referrer?: string }>
      subtitles: unknown[]
    }

    // One embed per audio type first, then extras, capped at four resolutions:
    // HD-2 dub and nothing else is left over, and unresolved embeds are dropped.
    expect(result.sources.map((source) => [source.server, source.audio_type, source.url])).toEqual([
      ['HD-1', 'sub', encFile],
      ['HD-2', 'sub', 'https://cdn.test/10029-bcdn/master.m3u8'],
      ['HD-1', 'dub', 'https://cdn.test/10039-tcdn/master.m3u8'],
      ['HD-1', 'hsub', 'https://cdn.test/10059-tcdn/master.m3u8'],
      ['VidCloud-1', 'sub', 'https://fxpy7.watching.onl/master.m3u8'],
    ])

    // Subtitles ride along from the megaplay payload, not from the (empty) API tracks.
    expect(result.subtitles).toEqual([
      { url: 'https://subs.test/mp-en.vtt', language: 'English', label: 'English' },
    ])
    expect(result.sources[0].referrer).toBe('https://megaplay.buzz/')
    // A /videojs/ embed still sends the bare origin; the CDNs refuse a Referer with a path.
    expect(result.sources[3].referrer).toBe('https://megaplay.buzz/')

    // Resolution happens in source order (the pick order only decides which four qualify),
    // and the embed's own CDN selector wins while embeds without one fall back to tcdn.
    const sourceCalls = fetchImpl.mock.calls
      .map((call) => call[0])
      .filter((url) => url.includes('getSourcesNew'))
    expect(sourceCalls).toEqual([
      'https://megaplay.buzz/stream/getSourcesNew?id=10019&s=bcdn',
      'https://megaplay.buzz/stream/getSourcesNew?id=10029&s=tcdn',
      'https://megaplay.buzz/stream/getSourcesNew?id=10029&s=bcdn',
      'https://megaplay.buzz/stream/getSourcesNew?id=10039&s=tcdn',
      'https://megaplay.buzz/videojs/stream/getSourcesNew?id=10059&s=tcdn',
    ])
    // 1 watch call + 4 resolutions x (embed + sources + playlist probe) + 1 CDN retry pair.
    expect(fetchImpl).toHaveBeenCalledTimes(15)
  })

  it('stops resolving embeds once the time budget is spent and keeps what it has', () => {
    let now = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
    const fetchImpl = vi.fn((url: string) => {
      let body = '#EXTM3U'
      if (url.includes('/api/watch/')) {
        const sources = [1, 2, 3].map((n) => ({
          server: `HD-${n}`, type: 'sub', m3u8: '', url: `https://megaplay.buzz/stream/s-2/${n}/sub`,
        }))
        body = JSON.stringify({ ok: true, data: { sources } })
      } else {
        now += 7000
        if (url.includes('/stream/s-2/')) body = '<div data-id="1"></div>'
        else if (url.includes('getSourcesNew')) body = JSON.stringify({ sources: [{ file: 'https://cdn.test/master.m3u8' }] })
      }
      return JSON.stringify({ status: 200, body })
    })

    try {
      const extension = loadExtension(createAnikotoExtension('https://anikoto-api.test'), fetchImpl)
      const result = extension.getSources('naruto-xyz::1') as { sources: Array<{ server: string }> }
      expect(result.sources.map((source) => source.server)).toEqual(['HD-1'])
      expect(fetchImpl).toHaveBeenCalledTimes(4)
    } finally {
      clock.mockRestore()
    }
  })
})
