const MIN_DIRECT_VIDEO_BYTES = 1_000_000

export function isLocalHlsPlaylist(path: string): boolean {
  return path.toLowerCase().endsWith('.m3u8')
}

export function shouldUseLocalDownload(path: string, fileSize: number): boolean {
  return isLocalHlsPlaylist(path) || fileSize >= MIN_DIRECT_VIDEO_BYTES
}

export function getInitialPlaybackTime(
  resumeTime: number,
  options: { isLegacyTsDownload: boolean },
): number {
  return options.isLegacyTsDownload ? 0 : resumeTime
}

/**
 * A start position set before the player loads (a phone handoff's `t`, a PiP expand)
 * belongs to its episode. The watch page's load effect re-runs as details, the video
 * server and the provider match arrive, so saved progress must not replace it on any
 * of those runs, only once the episode changes.
 */
export function keepsPresetResume(presetEpisodeId: string | null, episodeId: string): boolean {
  return presetEpisodeId !== null && presetEpisodeId === episodeId
}

export function canSeekLocalDownload(options: { isLegacyTsDownload: boolean }): boolean {
  return !options.isLegacyTsDownload
}
