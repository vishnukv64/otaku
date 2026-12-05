/**
 * One-shot "open the detail screen like this" request, set by an entry point (e.g. the poster
 * quick-actions "Download episodes") right before it opens the detail. The anime detail (phone and
 * desktop) takes it on open for the matching media. A module-level slot avoids threading a prop
 * through every screen that can open a detail.
 */
export interface DetailIntent {
  mediaId: string
  /** Open on the Episodes tab in Select mode, ready to download. */
  selectEpisodes?: boolean
  /** Back from the player: open on the Episodes tab, scrolled to the episode watched last. */
  fromPlayer?: boolean
}

let pending: DetailIntent | null = null

export function requestDetailIntent(intent: DetailIntent): void {
  pending = intent
}

/**
 * Returns the intent if it targets this media, and clears it on the next task: StrictMode runs a
 * mount effect twice in one commit (the reset effect too), so both runs must see it.
 */
export function takeDetailIntent(mediaId: string): DetailIntent | null {
  if (!pending || pending.mediaId !== mediaId) return null
  const intent = pending
  setTimeout(() => {
    if (pending === intent) pending = null
  })
  return intent
}

/** The episode with the latest watch time, i.e. the one the player just left. */
export function lastWatchedEpisodeId(
  history: Iterable<{ episode_id: string; last_watched: string }>
): string | null {
  let best: { episode_id: string; last_watched: string } | null = null
  for (const h of history) if (!best || h.last_watched > best.last_watched) best = h
  return best?.episode_id ?? null
}

/** Scrolls the rendered episode tile into view; false while it is not on screen yet. */
export function scrollToEpisode(episodeId: string): boolean {
  const el = document.querySelector(`[data-episode-id="${CSS.escape(episodeId)}"]`)
  el?.scrollIntoView({ block: 'center' })
  return !!el
}
