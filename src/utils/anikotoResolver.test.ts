import { describe, expect, it } from 'vitest'
import type { MediaDetails, SearchResult } from '@/types/extension'
import {
  buildAnikotoSearchQueries,
  pickBestAnikotoMatch,
  resolveAnikotoSlug,
  scoreAnikotoCandidate,
} from './anikotoResolver'

function details(overrides: Partial<MediaDetails>): MediaDetails {
  return {
    id: 'mal-1',
    title: 'Tensei shitara Dainana Ouji Datta node, Kimama ni Majutsu wo Kiwamemasu',
    english_name: 'I Was Reincarnated as the 7th Prince so I Can Take My Time Perfecting My Magical Ability',
    native_name: undefined,
    title_synonyms: [],
    genres: [],
    episodes: [],
    type: 'TV',
    episode_count: 12,
    ...overrides,
  }
}

function result(overrides: Partial<SearchResult>): SearchResult {
  return {
    id: 'candidate',
    title: 'Candidate',
    ...overrides,
  }
}

describe('Anikoto resolver', () => {
  it('rejects a sequel hit when the target title has no sequel season marker', () => {
    const target = details({})
    const seasonTwo = result({
      id: 'season-2',
      title: 'I Was Reincarnated as the 7th Prince so I Can Take My Time Perfecting My Magical Ability Season 2',
      native_name: 'Tensei shitara Dainana Ouji Datta node, Kimama ni Majutsu wo Kiwamemasu 2nd Season',
      available_episodes: 12,
      media_type: 'TV',
    })
    const seasonOne = result({
      id: 'season-1',
      title: 'I Was Reincarnated as the 7th Prince so I Can Take My Time Perfecting My Magical Ability',
      native_name: 'Tensei shitara Dainana Ouji Datta node, Kimama ni Majutsu wo Kiwamemasu',
      available_episodes: 12,
      media_type: 'TV',
    })

    expect(scoreAnikotoCandidate(target, seasonTwo)).toBe(0)
    expect(pickBestAnikotoMatch(target, [seasonTwo, seasonOne])?.id).toBe('season-1')
  })

  it('accepts season two when the target titles carry the same season marker', () => {
    const target = details({
      title: 'Dandadan 2nd Season',
      english_name: 'Dan Da Dan Season 2',
      native_name: undefined,
      title_synonyms: ['DAN DA DAN Season 2'],
    })
    const candidate = result({
      id: 'dan-da-dan-season-2-hhxir',
      title: 'Dan Da Dan Season 2',
      native_name: 'Dandadan 2nd Season',
      available_episodes: 12,
      media_type: 'TV',
    })

    expect(pickBestAnikotoMatch(target, [candidate])?.id).toBe('dan-da-dan-season-2-hhxir')
  })

  it('accepts an arc-named season that matches exactly but carries no season number', () => {
    const target = details({
      title: 'Jujutsu Kaisen: Shimetsu Kaiyuu - Zenpen',
      english_name: 'JUJUTSU KAISEN Season 3: The Culling Game Part 1',
      title_synonyms: ['Jujutsu Kaisen 3rd Season', 'JJK3'],
    })
    const exact = result({
      id: 'jujutsu-kaisen-shimetsu-kaiyuu-zoku-hen-29dd',
      title: 'Jujutsu Kaisen: Shimetsu Kaiyuu - Zenpen',
      title_synonyms: ['Jujutsu Kaisen: The Culling Game Part 1'],
      media_type: 'tv',
    })
    const firstSeason = result({ id: 'jujutsu-kaisen-650f', title: 'Jujutsu Kaisen', available_episodes: 24, media_type: 'tv' })

    expect(scoreAnikotoCandidate(target, firstSeason)).toBe(0)
    expect(pickBestAnikotoMatch(target, [firstSeason, exact])?.id).toBe('jujutsu-kaisen-shimetsu-kaiyuu-zoku-hen-29dd')
  })

  it('searches spellings that differ only in punctuation', () => {
    const queries = buildAnikotoSearchQueries(details({ title: 'One Punch Man', english_name: 'One-Punch Man' }))
    expect(queries.slice(0, 2)).toEqual(['One-Punch Man', 'One Punch Man'])
  })

  it('ignores provider labels such as (Dub)', () => {
    const target = details({ title: 'Tokyo Revengers: Santen Sensou-hen', english_name: undefined, episode_count: undefined })
    const candidate = result({ id: 'tr', title: 'Tokyo Revengers: Santen Sensou-hen (Dub)', media_type: 'tv' })
    expect(pickBestAnikotoMatch(target, [candidate])?.id).toBe('tr')
  })

  describe('exact title matching', () => {
    const pick = (d: Partial<MediaDetails>, c: SearchResult[]) => pickBestAnikotoMatch(details(d), c)?.id

    it('matches "×" and "Cour" spellings against "x" and "Part"', () => {
      const d = { title: 'SPY×FAMILY Part 2', english_name: 'SPY x FAMILY Cour 2', year: 2022, type: 'TV' }
      expect(pick(d, [
        result({ id: 'part1', title: 'Spy x Family', year: 2022, media_type: 'tv' }),
        result({ id: 'part2', title: 'Spy x Family Part 2', year: 2022, media_type: 'tv' }),
      ])).toBe('part2')
      expect(buildAnikotoSearchQueries(details(d))).toContain('spy x family part 2')
    })

    it('matches a native title against the provider original title', () => {
      expect(pick(
        { title: 'Nope', english_name: undefined, native_name: '銀魂゜', year: 2015 },
        [result({ id: 'g', title: 'Other', native_name: '銀魂゜', year: 2015 })],
      )).toBe('g')
    })

    it('matches "Gintama°" despite a season number only in the English title', () => {
      expect(pick(
        { title: 'Gintama°', english_name: 'Gintama Season 3', native_name: undefined, year: 2015 },
        [
          result({ id: 'base', title: 'Gintama', year: 2006 }),
          result({ id: 'deg', title: 'Gintama°', title_synonyms: ['Gintama Season 4'], year: 2015 }),
        ],
      )).toBe('deg')
    })

    it('ignores "The Movie" labels and diacritics', () => {
      expect(pick(
        { title: 'Kanketsu', english_name: 'Gintama: The Final Chapter - Be Forever Yorozuya', type: 'Movie', year: 2013 },
        [result({ id: 'm', title: 'x', title_synonyms: ['Gintama: The Movie: The Final Chapter: Be Forever Yorozuya'], media_type: 'movie', year: 2013 })],
      )).toBe('m')
    })

    it('rejects a same-title remake from another decade', () => {
      expect(pick(
        { title: 'Fruits Basket', english_name: 'Fruits Basket', year: 2019 },
        [result({ id: 'old', title: 'Fruits Basket', year: 2001 })],
      )).toBeUndefined()
    })

    it('rejects a TV entry for a movie of the same name', () => {
      expect(pick(
        { title: 'Mugen Ressha-hen', english_name: undefined, type: 'Movie', year: 2020 },
        [result({ id: 'tv', title: 'Mugen Ressha-hen', media_type: 'tv', year: 2021 })],
      )).toBeUndefined()
    })
  })

  describe('near-identical long titles', () => {
    const target = details({
      title: 'Kono Subarashii Sekai ni Shukufuku wo Kurenai Densetsu',
      english_name: undefined,
      native_name: undefined,
      type: 'Movie',
      episode_count: 1,
    })
    const spelledDifferently = result({
      id: 'kono-subarashii-sekai-ni-syukufuku-o-kurenai-densetsu',
      title: 'Kono Subarashii Sekai ni Syukufuku o Kurenai Densetsu',
      media_type: 'Movie',
      available_episodes: 1,
    })

    it('matches a provider spelling a word or two differently', () => {
      expect(pickBestAnikotoMatch(target, [spelledDifferently])?.id).toBe(spelledDifferently.id)
    })

    it('never matches a numbered sequel or an unrelated title that way', () => {
      expect(pickBestAnikotoMatch(target, [{ ...spelledDifferently, title: spelledDifferently.title + ' 2' }])).toBeNull()
      expect(pickBestAnikotoMatch(details({ title: 'Kanojo Okarishimasu', english_name: undefined }), [
        result({ id: 'x', title: 'Kanojo mo Kanojo', media_type: 'TV', available_episodes: 12 }),
      ])).toBeNull()
    })

    it('falls back to the opening words when full-title searches find nothing', async () => {
      const queries: string[] = []
      const search = async (q: string) => {
        queries.push(q)
        return { results: q === 'kono subarashii' ? [spelledDifferently] : [], has_next_page: false }
      }
      expect((await resolveAnikotoSlug(target, search))?.id).toBe(spelledDifferently.id)
      expect(queries[queries.length - 1]).toBe('kono subarashii')
    })
  })

  describe('early stop', () => {
    const target = details({ year: 2024 })
    const searchFor = (hits: SearchResult[]) => {
      const queries: string[] = []
      const search = async (q: string) => {
        queries.push(q)
        return { results: queries.length === 1 ? hits : [], has_next_page: false }
      }
      return { queries, search }
    }

    it('stops at the first exact title', async () => {
      const exact = result({
        id: 'exact',
        title: target.english_name!,
        year: 2024,
        media_type: 'TV',
        available_episodes: 12,
      })
      const { queries, search } = searchFor([exact])
      expect((await resolveAnikotoSlug(target, search))?.id).toBe('exact')
      expect(queries).toHaveLength(1)
    })

    it('keeps searching every title when the best hit is only a near title', async () => {
      // Same title once the season marker is stripped: 90, not an exact 120.
      const near = result({
        id: 'near',
        title: `${target.english_name} Season 1`,
        year: 2024,
        media_type: 'TV',
        available_episodes: 12,
      })
      const { queries, search } = searchFor([near])
      expect((await resolveAnikotoSlug(target, search))?.id).toBe('near')
      expect(queries).toEqual(buildAnikotoSearchQueries(target))
    })
  })
})
