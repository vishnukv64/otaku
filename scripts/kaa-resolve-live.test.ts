import { execFileSync } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'
import { KAA_EXTENSION } from '../src/extensions/kaa-extension'
import {
  buildAnikotoSearchQueries,
  pickBestAnikotoMatch,
  resolveAnikotoSlug,
} from '../src/utils/anikotoResolver'
import type { MediaDetails, SearchResults } from '../src/types/extension'

// Times the player's title resolution against live KAA search (curl, sequential like
// the app) and checks the early stop picks the same show as running every query.
// KAA_LIVE=1 pnpm exec vitest run scripts/kaa-resolve-live.test.ts
describe.skipIf(!process.env.KAA_LIVE)('kaa resolve live', () => {
  const curl = (args: string[]) =>
    execFileSync('curl', ['-s', ...args], { maxBuffer: 20e6 }).toString()
  const liveFetch = (
    url: string,
    o: { method?: string; headers?: Record<string, string>; body?: string }
  ) => {
    const h = Object.entries(o.headers ?? {}).flatMap(([k, v]) => ['-H', `${k}: ${v}`])
    const body = o.body ? ['-X', 'POST', '--data-binary', o.body] : []
    const out = curl(['-w', '\nSTATUS:%{http_code}', ...h, ...body, url])
    const i = out.lastIndexOf('\nSTATUS:')
    return JSON.stringify({ status: Number(out.slice(i + 8)), body: out.slice(0, i) })
  }
  const ext = new Function('__fetch', '__log', `${KAA_EXTENSION}; return extensionObject;`)(
    liveFetch,
    vi.fn()
  ) as {
    search: (q: string, page: number) => SearchResults
  }

  // The fields the resolver reads, as Jikan reports them (pinned: Jikan is often down).
  const show = (
    id: string,
    title: string,
    english_name: string,
    native_name: string,
    year: number,
    episode_count: number | undefined
  ): MediaDetails => ({
    id,
    title,
    english_name,
    native_name,
    title_synonyms: [],
    year,
    type: 'TV',
    episode_count,
    genres: [],
    episodes: [],
  })
  const shows = [
    show(
      '52991',
      'Sousou no Frieren',
      "Frieren: Beyond Journey's End",
      '葬送のフリーレン',
      2023,
      28
    ),
    show('1735', 'Naruto: Shippuuden', 'Naruto Shippuden', 'ナルト- 疾風伝', 2007, 500),
    show('21', 'One Piece', 'One Piece', 'ONE PIECE', 1999, undefined),
  ]

  it.each(shows)(
    'MAL $id: early stop',
    async (d) => {
      const malId = d.id
      let searches = 0
      const t = performance.now()
      const early = await resolveAnikotoSlug(d, async (q) => (searches++, ext.search(q, 1)))
      const earlyMs = performance.now() - t

      const t2 = performance.now()
      const all = buildAnikotoSearchQueries(d).flatMap((q) => ext.search(q, 1).results)
      const allMs = performance.now() - t2

      console.log(
        `MAL ${malId} ${early?.id} score ${early?.score}: ${searches} search(es) ${Math.round(earlyMs)} ms;` +
          ` all ${buildAnikotoSearchQueries(d).length} queries ${Math.round(allMs)} ms`
      )
      expect(early).not.toBeNull()
      expect(early?.id).toBe(pickBestAnikotoMatch(d, all)?.id)
    },
    120000
  )
})
