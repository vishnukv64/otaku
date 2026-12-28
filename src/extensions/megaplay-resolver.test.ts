import { describe, expect, it, vi } from 'vitest'
import {
  MEGAPLAY_AES_IV,
  MEGAPLAY_AES_KEY,
  MEGAPLAY_RESOLVER_JS,
} from './megaplay-resolver'

interface ResolvedStream {
  file: string
  tracks: Array<{ file: string; label?: string }>
  intro: unknown
  outro: unknown
}

type FetchText = (url: string, referer: string | null) => string

interface ResolverSandbox {
  megaplayDecryptEnc: (enc: string) => { file: string }
  megaplayResolve: (
    embedUrl: string,
    fetchText: FetchText,
    verify?: boolean,
  ) => ResolvedStream | null
  megaplayIsEmbed: (url: string) => boolean
  megaplayCdnFor: (url: string) => string
  megaplayCdnCandidates: (url: string) => string[]
}

/** Evaluates the injected resolver exactly as the extension sandbox would. */
function loadResolver(): ResolverSandbox {
  return new Function(
    `${MEGAPLAY_RESOLVER_JS}; return { megaplayDecryptEnc, megaplayResolve, megaplayIsEmbed, megaplayCdnFor, megaplayCdnCandidates };`,
  )() as ResolverSandbox
}

// Built on an explicit ArrayBuffer so the result satisfies BufferSource under strict TS.
function padded(secret: string, size: number) {
  const bytes = new Uint8Array(new ArrayBuffer(size))
  bytes.set(new TextEncoder().encode(secret).slice(0, size))
  return bytes
}

/**
 * Reproduces megaplay's wire format with an independent implementation (WebCrypto):
 * AES-256-CBC under a zero-padded key, base64url encoded.
 */
async function encryptLikeMegaplay(payload: unknown): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    padded(MEGAPLAY_AES_KEY, 32),
    { name: 'AES-CBC' },
    false,
    ['encrypt'],
  )
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-CBC', iv: padded(MEGAPLAY_AES_IV, 16) },
    key,
    new Uint8Array(new TextEncoder().encode(JSON.stringify(payload))),
  )
  let binary = ''
  for (const byte of new Uint8Array(encrypted)) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const resolver = loadResolver()

describe('megaplay AES decryption', () => {
  it('matches WebCrypto for payloads spanning several block boundaries', async () => {
    // Covers sub-block, exact-multiple, and multi-block ciphertexts including PKCS#7 edges.
    for (const length of [1, 5, 15, 16, 17, 31, 40]) {
      const payload = { file: `https://cdn.test/${'a'.repeat(length)}/master.m3u8` }
      expect(resolver.megaplayDecryptEnc(await encryptLikeMegaplay(payload))).toEqual(payload)
    }
  })

  it('decrypts a ciphertext captured from the live endpoint', () => {
    // GET https://megaplay.buzz/stream/getSourcesNew?id=177685&s=tcdn (2026-09-15).
    const enc =
      'wdeBruh3qqn_i5wUNnyaPW3GxFWAz0PzUtHz-gGMUfWlow6swVhN5m3cAJZeINvPDKPna2iW-XimKVSP_RdRylzpto17nVks7eefQdcKsKSqcLgoOguYbZwuOL7j31-8LmICdNlsuP891OkYb-1MFtKky6ovUAUraVXmU2PQRRs'
    expect(resolver.megaplayDecryptEnc(enc)).toEqual({
      file: 'https://megap.akirax.buzz/611a1a4eb05e5e111d7e0ff2f7d7b3cd/b2da3714d94ec8b3e062f6e647f072cd/master.m3u8',
    })
  })

  it('preserves non-ASCII bytes through the UTF-8 round trip', async () => {
    const payload = { file: 'https://cdn.test/アニメ/master.m3u8' }
    expect(resolver.megaplayDecryptEnc(await encryptLikeMegaplay(payload))).toEqual(payload)
  })

  it('rejects ciphertext that is not a whole number of AES blocks', () => {
    expect(() => resolver.megaplayDecryptEnc('YWJj')).toThrow(/whole number of AES blocks/)
  })
})

describe('megaplay embed detection', () => {
  it('recognises megaplay embeds only', () => {
    expect(resolver.megaplayIsEmbed('https://megaplay.buzz/stream/s-2/976085/sub')).toBe(true)
    expect(resolver.megaplayIsEmbed('https://watching.onl/stream/s-2/1/sub')).toBe(false)
    expect(resolver.megaplayIsEmbed('')).toBe(false)
  })

  it('keeps the embed CDN selector and falls back to tcdn', () => {
    expect(resolver.megaplayCdnFor('https://megaplay.buzz/stream/s-2/1/sub?s=bcdn')).toBe('bcdn')
    // No selector at all resolves to a host that 403s, so a default is mandatory.
    expect(resolver.megaplayCdnFor('https://megaplay.buzz/stream/s-2/1/sub')).toBe('tcdn')
  })

  it('orders CDN candidates with the embed selector first and no duplicates', () => {
    expect(resolver.megaplayCdnCandidates('https://megaplay.buzz/stream/s-2/1/sub?s=bcdn')).toEqual([
      'bcdn',
      'tcdn',
    ])
    expect(resolver.megaplayCdnCandidates('https://megaplay.buzz/stream/s-2/1/sub')).toEqual([
      'tcdn',
      'bcdn',
    ])
  })
})

describe('megaplayResolve', () => {
  const embedHtml = '<div id="megaplay-player" data-id="177685" data-realid="976085"></div>'

  it('walks embed -> data-id -> getSourcesNew and decrypts the playlist URL', async () => {
    const enc = await encryptLikeMegaplay({ file: 'https://megap.akirax.buzz/a/b/master.m3u8' })
    const fetchText = vi.fn<FetchText>((url) => {
      if (url.includes('/stream/s-2/')) return embedHtml
      return JSON.stringify({
        t: 1,
        enc,
        tracks: [{ file: 'https://sub.test/eng.vtt', label: 'English' }],
        intro: { start: 0, end: 0 },
        outro: { start: 1326, end: 1412 },
      })
    })

    const resolved = resolver.megaplayResolve(
      'https://megaplay.buzz/stream/s-2/976085/sub?s=bcdn',
      fetchText,
    )

    expect(resolved?.file).toBe('https://megap.akirax.buzz/a/b/master.m3u8')
    expect(resolved?.tracks).toHaveLength(1)
    expect(resolved?.outro).toEqual({ start: 1326, end: 1412 })
    expect(fetchText).toHaveBeenCalledTimes(2)
    expect(fetchText.mock.calls[1][0]).toBe(
      'https://megaplay.buzz/stream/getSourcesNew?id=177685&s=bcdn',
    )
    // The sources call must carry the embed as its referer or megaplay rejects it.
    expect(fetchText.mock.calls[1][1]).toBe('https://megaplay.buzz/stream/s-2/976085/sub?s=bcdn')
  })

  it('uses a plaintext sources array when megaplay stops encrypting', () => {
    const fetchText = vi.fn<FetchText>((url) =>
      url.includes('/stream/s-2/')
        ? embedHtml
        : JSON.stringify({ sources: [{ file: 'https://plain.test/master.m3u8' }], tracks: [] }),
    )

    expect(resolver.megaplayResolve('https://megaplay.buzz/stream/s-2/1/sub', fetchText)?.file).toBe(
      'https://plain.test/master.m3u8',
    )
  })

  it('defaults the CDN selector when the embed URL carries none', () => {
    const fetchText = vi.fn<FetchText>((url) =>
      url.includes('/stream/s-2/')
        ? embedHtml
        : JSON.stringify({ sources: { file: 'https://plain.test/master.m3u8' } }),
    )

    resolver.megaplayResolve('https://megaplay.buzz/stream/s-2/1/sub', fetchText)
    expect(fetchText.mock.calls[1][0]).toContain('&s=tcdn')
  })

  it('ignores non-megaplay embeds', () => {
    const fetchText = vi.fn<FetchText>(() => '')
    expect(resolver.megaplayResolve('https://watching.onl/stream/s-2/1/sub', fetchText)).toBeNull()
    expect(fetchText).not.toHaveBeenCalled()
  })

  it('throws when the embed page has no data-id', () => {
    const fetchText = vi.fn<FetchText>(() => '<html><body>gone</body></html>')
    expect(() =>
      resolver.megaplayResolve('https://megaplay.buzz/stream/s-2/1/sub', fetchText),
    ).toThrow(/did not expose a data-id/)
  })

  it('throws when megaplay returns neither sources nor enc', () => {
    const fetchText = vi.fn<FetchText>((url) =>
      url.includes('/stream/s-2/') ? embedHtml : JSON.stringify({ t: 1, tracks: [] }),
    )
    expect(() =>
      resolver.megaplayResolve('https://megaplay.buzz/stream/s-2/1/sub', fetchText),
    ).toThrow(/no playable file/)
  })

  describe('with verification', () => {
    /** Serves a playlist for `playableCdn` only; every other CDN's host refuses. */
    function fetchTextFor(playableCdn: string | null) {
      return vi.fn<FetchText>((url) => {
        if (url.includes('/stream/s-2/')) return embedHtml
        const cdn = url.match(/[?&]s=([a-z]+)/)?.[1]
        if (cdn) {
          return JSON.stringify({ sources: [{ file: `https://${cdn}.test/master.m3u8` }] })
        }
        if (url === `https://${playableCdn}.test/master.m3u8`) return '#EXTM3U\nindex-f1.m3u8'
        throw new Error('HTTP 403 for ' + url)
      })
    }

    it('keeps the first CDN when its playlist serves', () => {
      const fetchText = fetchTextFor('tcdn')
      const resolved = resolver.megaplayResolve(
        'https://megaplay.buzz/stream/s-2/1/sub',
        fetchText,
        true,
      )

      expect(resolved?.file).toBe('https://tcdn.test/master.m3u8')
      // embed + sources + playlist probe, with no fallback attempt.
      expect(fetchText).toHaveBeenCalledTimes(3)
    })

    it('falls back to the other CDN when the first host refuses the playlist', () => {
      const fetchText = fetchTextFor('bcdn')
      const resolved = resolver.megaplayResolve(
        'https://megaplay.buzz/stream/s-2/1/sub',
        fetchText,
        true,
      )

      expect(resolved?.file).toBe('https://bcdn.test/master.m3u8')
      expect(
        fetchText.mock.calls.map((call) => call[0]).filter((url) => url.includes('getSourcesNew')),
      ).toEqual([
        'https://megaplay.buzz/stream/getSourcesNew?id=177685&s=tcdn',
        'https://megaplay.buzz/stream/getSourcesNew?id=177685&s=bcdn',
      ])
    })

    it('falls back to the other CDN when the first payload cannot be decrypted', () => {
      const good = fetchTextFor('bcdn')
      const fetchText = vi.fn<FetchText>((url, referer) =>
        url.endsWith('&s=tcdn') ? JSON.stringify({ t: 1, enc: 'YWJj' }) : good(url, referer),
      )
      expect(
        resolver.megaplayResolve('https://megaplay.buzz/stream/s-2/1/sub', fetchText, true)?.file,
      ).toBe('https://bcdn.test/master.m3u8')
    })

    it('rejects the embed when no CDN serves, so it never becomes the default source', () => {
      const fetchText = fetchTextFor(null)
      expect(() =>
        resolver.megaplayResolve('https://megaplay.buzz/stream/s-2/1/sub', fetchText, true),
      ).toThrow(/did not serve/)
    })

    it('probes the playlist with the megaplay origin as referer', () => {
      const fetchText = fetchTextFor('tcdn')
      resolver.megaplayResolve('https://megaplay.buzz/stream/s-2/1/sub', fetchText, true)

      const probe = fetchText.mock.calls.find((call) => call[0].includes('master.m3u8'))
      expect(probe?.[1]).toBe('https://megaplay.buzz/')
    })
  })
})
