# Pair & sync: Otaku phone ↔ Otaku Mac over the LAN or your own relay

Status: **experimental, off by default** (Settings › Pair & sync). Mock: `.praxis/design/01a1b642-4348-7d3e-9cf2-fde051ed2e46/files/pair.html`.

## Goal

Pair the Otaku phone app with Otaku on the user's Mac by scanning a QR code, then keep watch progress, library and reading progress in sync both ways, share usage stats, hand an episode/chapter off between devices, and let the phone act as a remote for the Mac player.

## Protocol

| Piece | Design |
|---|---|
| Link | Room id + 32-byte AES-256 room key + 16-byte write token; `host/r/<room>.<secret>` (`/r/<room>.<secret>` with no relay), carried in the QR (`otaku://pair?l=<FullLink>`) |
| Transport | WebSocket `wss://<relay>/r/<room>?role=host|guest` with an admission ack and reconnect with backoff; the Mac dials as **host**, the phone as **guest**. On the same Wi-Fi the phone dials the Mac's LAN listener directly |
| Encryption | AES-256-GCM, 12-byte nonce; wire = JSON `{Nonce, Body}` (base64), via the `aes-gcm` + `base64` crates |
| Frames | `{kind, data, seq, dev}`; `seq` is a strictly increasing µs counter sealed with the frame (replay guard) |
| Verification | 4 words from `SHA-256(roomKey)`, compared on both screens before approval; the 6-digit code is the typed form of the same link (short-lived lookup on the Mac) |
| Auth | Optional relay token (`Authorization: Bearer`) for relays that require a sign-in; an open relay needs none |

A relay stays **content-blind**: it only routes ciphertext by room id.

## Relay: bring your own

There is **no hosted relay** and no relay URL in the code. Pair & sync works without one:

1. **LAN (default).** The Mac runs a sealed-protocol listener on the local network and advertises it over Bonjour/mDNS; the phone dials it directly and re-finds it by device id when its IP changes. Works only on the same Wi-Fi.
2. **Your own relay (optional).** Set a `wss://` (or `ws://`) URL in Settings › Pair & sync to sync away from home. If the relay asks for a sign-in, a "Relay sign-in" row appears (PKCE against the relay's `/login`); an open relay needs none.

With no relay URL set the app never dials a relay.

## Otaku frame kinds

| Kind | Direction | Data |
|---|---|---|
| `hello` | both | device id, name, platform, app version, schema version, capabilities |
| `sync-pull` | both | `since` cursor per table |
| `sync-push` | both | batch of change records (below) |
| `sync-ack` | both | highest applied `hlc` per table |
| `stats` | both | daily watch/read seconds per device (for combined Stats) |
| `presence` | both | now playing (media, episode, position) for handoff cards |
| `handoff` | both | "continue here": media, episode/chapter, position |
| `remote` | phone→Mac | play, pause, seek ±s/abs, next, prev, volume |
| `ping` / `bye` | both | liveness, unpair |

## Sync model

- **Records:** `watch_history` (media, episode, position, completed, last_watched), `reading_history` (manga, chapter, page, completed), `library` (status, favorite, score, tags), `library_tags`, `media` (cached metadata only as needed).
- **Change log:** a new table `sync_changes(table, key, payload_json, hlc, device_id, deleted)` written by triggers (or by the Rust commands that already write those tables). `hlc` = hybrid logical clock (`unix_ms << 16 | counter`), so ordering survives clock skew.
- **Merge:** per record, **highest `hlc` wins**; ties break on device id. Overwritten values go to `sync_conflicts` (kept 30 days) and the app shows a summary ("3 changes from MacBook replaced older ones").
- **Watch progress special case:** `completed=true` never reverts to false by an older write; position takes the newer `hlc`.
- **Offline queue:** changes stay in `sync_changes` until acked; the status chip shows "N changes waiting".
- **First sync:** both sides send everything since 0; the conflict summary is shown once.

## Pairing flow (matches the mock)

1. Mac: Settings › Pair & sync › Link a phone → generates a link (`GenerateLink(relay, write=true)` equivalent), shows QR + 6-digit code (2 min, single use), dials the relay as host when one is set.
2. Phone: You › Pair with Mac → camera (or type the code) → dials as guest → both show 4 words → user approves on the Mac.
3. Phone names itself; both store `{device_id, name, room_id, room_key, write_token, relay_url, paired_at}` in a new `paired_devices` table (room key in the OS keychain where available).
4. Unpair on either side deletes the key and sends `bye`; the other side drops the room.

## Native work

- **Mac (Rust, `src-tauri`):** `sync/` module: link + sealing + WebSocket client (add `tokio-tungstenite`), change log + merge, LAN listener on the existing video server port, Tauri commands/events for the UI.
- **Phone:** same Rust module (it compiles for iOS); camera QR scan via a small Tauri plugin or the WebView `getUserMedia` + a JS QR decoder (decide in implementation; WebView path avoids native plugin work).
- **UI:** the screens in `pair.html` (You row, Settings › Pair & sync, scan/verify/name/connecting/ready, device list/detail, sync status chip, conflict summary, combined Stats, handoff card, remote, send-to-Mac, error states).

## Risks

- Away-from-home sync needs a relay the user runs; without one, sync waits until both devices share a Wi-Fi.
- iOS camera permission + background WebSocket limits: sync runs while the app is foregrounded; on resume it pulls.
- Schema drift: `hello` carries a schema version; a too-old peer gets the "Update Otaku on your Mac" state.

## Estimate

Protocol + sync core 2 days, pairing UI + QR 1 day, stats/handoff/remote 1 day, tests (merge rules, HLC, sealing round-trip against Go test vectors) included.
