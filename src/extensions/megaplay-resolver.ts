// Megaplay stream resolver, injected into the extension sandbox.
//
// Anikoto's API stops at a megaplay.buzz embed URL and leaves `m3u8` empty, because
// megaplay stopped serving plaintext sources: `GET /stream/getSourcesNew?id=<fileId>`
// answers `{ t: 1, enc: "<base64url>", tracks, intro, outro }` where `enc` is the
// AES-256-CBC ciphertext of `{"file":"<master.m3u8>"}`.
//
// The key/IV pair below is the one megaplay's own player ships in
// https://megaplay.buzz/lib/newclient.min.js (`trustAesKey` / `trustAesIv`); the key is a
// 16-byte ASCII string zero-padded to 32 bytes, so the cipher is AES-256 despite the
// short secret. Verified against Node's crypto in megaplay-resolver.test.ts.
//
// The `s` CDN parameter is NOT optional: without it the decrypted playlist points at
// fetch.nexabloom.top, which answers 403 to everyone (browser included). `s=tcdn` and
// `s=bcdn` return hosts that actually serve the playlist.
//
// The sandbox is QuickJS via rquickjs with only `__fetch`/`__log` injected — no WebCrypto,
// no atob, no Buffer — so base64 and AES are implemented here in plain ES5-compatible JS.

export const MEGAPLAY_EMBED_HOST = 'megaplay.buzz'
export const MEGAPLAY_AES_KEY = 'i?LMTAx0Q6,:}50U'
export const MEGAPLAY_AES_IV = "W0;27ToaUpl_P%'c"
export const MEGAPLAY_DEFAULT_CDN = 'tcdn'

/** Known CDN selectors, tried in order when the first one refuses to serve the playlist. */
export const MEGAPLAY_CDNS = ['tcdn', 'bcdn']

/** Max embeds resolved per getSources call; each costs three to five sequential requests. */
export const MEGAPLAY_MAX_RESOLVE = 4

/** No new megaplay request starts after this long, so slow hosts cannot stack up. */
export const MEGAPLAY_BUDGET_MS = 20000

export const MEGAPLAY_RESOLVER_JS = `
var MP_EMBED_HOST = ${JSON.stringify(MEGAPLAY_EMBED_HOST)};
var MP_AES_KEY = ${JSON.stringify(MEGAPLAY_AES_KEY)};
var MP_AES_IV = ${JSON.stringify(MEGAPLAY_AES_IV)};
var MP_DEFAULT_CDN = ${JSON.stringify(MEGAPLAY_DEFAULT_CDN)};
var MP_CDNS = ${JSON.stringify(MEGAPLAY_CDNS)};

var MP_SBOX = [
  0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
  0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
  0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
  0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
  0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
  0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
  0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
  0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
  0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
  0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
  0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
  0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
  0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
  0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
  0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
  0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16
];

var MP_INV_SBOX = (function() {
  var inv = new Array(256);
  for (var i = 0; i < 256; i++) inv[MP_SBOX[i]] = i;
  return inv;
})();

function mpXtime(a) {
  return ((a << 1) ^ ((a & 0x80) ? 0x1b : 0)) & 0xff;
}

function mpMul(a, b) {
  var result = 0;
  while (b > 0) {
    if (b & 1) result ^= a;
    a = mpXtime(a);
    b >>= 1;
  }
  return result & 0xff;
}

function mpUtf8Bytes(text) {
  var bytes = [];
  for (var i = 0; i < text.length; i++) {
    var code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return bytes;
}

function mpUtf8Decode(bytes) {
  var out = '';
  for (var i = 0; i < bytes.length; ) {
    var byte = bytes[i];
    if (byte < 0x80) {
      out += String.fromCharCode(byte);
      i += 1;
    } else if (byte < 0xe0) {
      out += String.fromCharCode(((byte & 0x1f) << 6) | (bytes[i + 1] & 0x3f));
      i += 2;
    } else {
      out += String.fromCharCode(((byte & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f));
      i += 3;
    }
  }
  return out;
}

var MP_B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function mpBase64UrlToBytes(input) {
  var text = String(input || '').replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
  var bytes = [];
  var buffer = 0;
  var bits = 0;
  for (var i = 0; i < text.length; i++) {
    var value = MP_B64_ALPHABET.indexOf(text.charAt(i));
    if (value < 0) continue;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return bytes;
}

/** Zero-pads a short ASCII secret to \`size\` bytes, which is what megaplay's player does. */
function mpPadKey(secret, size) {
  var key = mpUtf8Bytes(secret).slice(0, size);
  while (key.length < size) key.push(0);
  return key;
}

function mpExpandKey(key) {
  var nk = key.length / 4;
  var rounds = nk + 6;
  var words = new Array(4 * (rounds + 1));
  for (var i = 0; i < nk; i++) {
    words[i] = [key[4 * i], key[4 * i + 1], key[4 * i + 2], key[4 * i + 3]];
  }
  var rcon = 1;
  for (var w = nk; w < words.length; w++) {
    var temp = words[w - 1].slice(0);
    if (w % nk === 0) {
      temp = [MP_SBOX[temp[1]] ^ rcon, MP_SBOX[temp[2]], MP_SBOX[temp[3]], MP_SBOX[temp[0]]];
      rcon = mpXtime(rcon);
    } else if (nk > 6 && w % nk === 4) {
      temp = [MP_SBOX[temp[0]], MP_SBOX[temp[1]], MP_SBOX[temp[2]], MP_SBOX[temp[3]]];
    }
    var prev = words[w - nk];
    words[w] = [prev[0] ^ temp[0], prev[1] ^ temp[1], prev[2] ^ temp[2], prev[3] ^ temp[3]];
  }
  return { words: words, rounds: rounds };
}

function mpAddRoundKey(state, words, round) {
  for (var c = 0; c < 4; c++) {
    var word = words[round * 4 + c];
    for (var r = 0; r < 4; r++) state[r + 4 * c] ^= word[r];
  }
}

function mpInvShiftRows(state) {
  for (var r = 1; r < 4; r++) {
    var row = [state[r], state[r + 4], state[r + 8], state[r + 12]];
    for (var c = 0; c < 4; c++) state[r + 4 * c] = row[(c - r + 4) % 4];
  }
}

function mpInvSubBytes(state) {
  for (var i = 0; i < 16; i++) state[i] = MP_INV_SBOX[state[i]];
}

function mpInvMixColumns(state) {
  for (var c = 0; c < 4; c++) {
    var a0 = state[4 * c], a1 = state[4 * c + 1], a2 = state[4 * c + 2], a3 = state[4 * c + 3];
    state[4 * c] = mpMul(a0, 14) ^ mpMul(a1, 11) ^ mpMul(a2, 13) ^ mpMul(a3, 9);
    state[4 * c + 1] = mpMul(a0, 9) ^ mpMul(a1, 14) ^ mpMul(a2, 11) ^ mpMul(a3, 13);
    state[4 * c + 2] = mpMul(a0, 13) ^ mpMul(a1, 9) ^ mpMul(a2, 14) ^ mpMul(a3, 11);
    state[4 * c + 3] = mpMul(a0, 11) ^ mpMul(a1, 13) ^ mpMul(a2, 9) ^ mpMul(a3, 14);
  }
}

function mpDecryptBlock(block, schedule) {
  var state = block.slice(0);
  mpAddRoundKey(state, schedule.words, schedule.rounds);
  for (var round = schedule.rounds - 1; round >= 1; round--) {
    mpInvShiftRows(state);
    mpInvSubBytes(state);
    mpAddRoundKey(state, schedule.words, round);
    mpInvMixColumns(state);
  }
  mpInvShiftRows(state);
  mpInvSubBytes(state);
  mpAddRoundKey(state, schedule.words, 0);
  return state;
}

/** AES-CBC decrypt with PKCS#7 unpadding; returns the plaintext bytes. */
function mpAesCbcDecrypt(cipherBytes, keyBytes, ivBytes) {
  if (!cipherBytes.length || cipherBytes.length % 16 !== 0) {
    throw new Error('Megaplay ciphertext is not a whole number of AES blocks');
  }
  var schedule = mpExpandKey(keyBytes);
  var previous = ivBytes.slice(0);
  var plain = [];
  for (var offset = 0; offset < cipherBytes.length; offset += 16) {
    var block = cipherBytes.slice(offset, offset + 16);
    var decrypted = mpDecryptBlock(block, schedule);
    for (var i = 0; i < 16; i++) plain.push(decrypted[i] ^ previous[i]);
    previous = block;
  }
  var padding = plain[plain.length - 1];
  if (padding > 0 && padding <= 16 && padding <= plain.length) {
    plain = plain.slice(0, plain.length - padding);
  }
  return plain;
}

/** Decrypts the \`enc\` blob megaplay returns and yields the parsed \`{ file }\` payload. */
function megaplayDecryptEnc(enc) {
  var bytes = mpBase64UrlToBytes(enc);
  var plain = mpAesCbcDecrypt(bytes, mpPadKey(MP_AES_KEY, 32), mpPadKey(MP_AES_IV, 16));
  return JSON.parse(mpUtf8Decode(plain));
}

function megaplayIsEmbed(url) {
  return String(url || '').indexOf(MP_EMBED_HOST) !== -1;
}

/** Scheme and host only: the CDNs answer 403 to a Referer with a path such as /videojs/. */
function megaplayReferer(embedUrl) {
  return String(embedUrl || '').split('/').slice(0, 3).join('/') + '/';
}

/** Reads the CDN selector off the embed URL; never empty, since no selector means a 403 host. */
function megaplayCdnFor(embedUrl) {
  var match = String(embedUrl || '').match(/[?&]s=([a-z0-9_-]+)/i);
  return match ? match[1] : MP_DEFAULT_CDN;
}

/**
 * The embed's own selector first, then the remaining known CDNs as fallbacks: each one
 * yields a playlist on a different host, and a host that refuses to serve is the failure
 * mode this resolver has to survive.
 */
function megaplayCdnCandidates(embedUrl) {
  var candidates = [megaplayCdnFor(embedUrl)];
  for (var i = 0; i < MP_CDNS.length; i++) {
    if (candidates.indexOf(MP_CDNS[i]) === -1) candidates.push(MP_CDNS[i]);
  }
  return candidates;
}

function megaplayFileIdFrom(html) {
  var match = String(html || '').match(/data-id=["'](\\d+)["']/);
  return match ? match[1] : null;
}

/** Pulls the plaintext file URL out of a getSources payload that is not encrypted. */
function megaplayPlainFile(payload) {
  var sources = payload && payload.sources;
  if (!sources) return null;
  if (typeof sources.file === 'string') return sources.file;
  if (Array.isArray(sources) && sources.length && typeof sources[0].file === 'string') return sources[0].file;
  return null;
}

/** True when the URL serves a real HLS playlist; a refusing CDN must not become the default. */
function megaplayPlaylistPlays(file, fetchText, referer) {
  try {
    return String(fetchText(file, referer)).indexOf('#EXTM3U') !== -1;
  } catch (error) {
    return false;
  }
}

/**
 * embedUrl -> { file, tracks } by walking megaplay's own chain:
 * embed page -> data-id -> /stream/getSourcesNew -> decrypt enc.
 * fetchText(url, referer) must return the response body as a string or throw.
 *
 * When verify is true every candidate CDN is tried until one actually serves the playlist,
 * so the first source handed to the player is a stream that plays rather than a guess.
 */
function megaplayResolve(embedUrl, fetchText, verify) {
  var url = String(embedUrl || '');
  if (!megaplayIsEmbed(url)) return null;

  var html = fetchText(url, null);
  var fileId = megaplayFileIdFrom(html);
  if (!fileId) throw new Error('Megaplay embed did not expose a data-id: ' + url);

  var origin = url.split('/stream/')[0];
  var candidates = verify ? megaplayCdnCandidates(url) : [megaplayCdnFor(url)];
  var lastError = null;

  for (var i = 0; i < candidates.length; i++) {
    var sourcesUrl = origin + '/stream/getSourcesNew?id=' + fileId + '&s=' + candidates[i];
    var payload;
    var file;
    try {
      payload = JSON.parse(fetchText(sourcesUrl, url));
      file = megaplayPlainFile(payload);
      if (!file && payload && payload.enc) file = megaplayDecryptEnc(payload.enc).file;
    } catch (error) {
      lastError = error;
      continue;
    }
    if (!file) {
      lastError = new Error('Megaplay returned no playable file for ' + sourcesUrl);
      continue;
    }
    if (verify && !megaplayPlaylistPlays(file, fetchText, megaplayReferer(url))) {
      lastError = new Error('Megaplay playlist did not serve for ' + file);
      continue;
    }

    return {
      file: file,
      tracks: Array.isArray(payload && payload.tracks) ? payload.tracks : [],
      intro: (payload && payload.intro) || null,
      outro: (payload && payload.outro) || null
    };
  }

  throw lastError || new Error('Megaplay returned no playable file for ' + url);
}
`
