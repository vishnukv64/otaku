/**
 * VideoPlayer Component
 *
 * Full-featured video player with HLS support, quality selection,
 * server selection, and episode navigation.
 *
 * UI matches mocks/watch.html exactly:
 * - Flex layout: video-area (flex-1) + episode sidebar (320px)
 * - Gradient overlays, center play button, skip intro
 * - Top bar with back button + title
 * - Controls: play, skip±10, volume, time | quality pill, server pill, next, fullscreen, sidebar toggle
 * - Progress bar with buffered + played + thumb + tooltip
 * - Episode sidebar with season tabs + thumbnailed list
 * - Keyboard shortcuts hint (auto-fades)
 */

import { audioModeLabel } from '@/utils/providerExtras'
import { buildPresence, remoteOp } from '@/utils/remote'
import { usePresenceSender, useRemoteControl } from '@/hooks/useRemoteControl'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import Hls from 'hls.js'
import { attachDash, isDashUrl, type DashHandle } from './dashPlayer'
import mpegts from 'mpegts.js'
import { Loader2, RotateCcw, SkipForward } from 'lucide-react'
import type { Subtitle, VideoSource } from '@/types/extension'
import {
  saveWatchProgress,
  deleteEpisodeDownload,
  getVideoServerInfo,
  type VideoServerUrls,
} from '@/utils/tauri-commands'
import { DownloadButton } from './DownloadButton'
import { MobilePlayerControls } from './MobilePlayerControls'
import { useMobileLayout } from '@/hooks/useMobileLayout'
import { useActiveSkip, useSeekPreview } from '@/hooks/usePlayerExtras'
import { usePlayerStore, type SubtitleFontFamily } from '@/store/playerStore'
import { useSettingsStore } from '@/store/settingsStore'
import { usePipStore } from '@/store/pipStore'
import { incognitoLatch, useIncognitoStore } from '@/store/incognitoStore'
import { IncognitoSwitch } from '@/components/ui/IncognitoSwitch'
import { notifySuccess } from '@/utils/notify'
import { isMobile, isAndroid, isIOS } from '@/utils/platform'
import {
  pickSource,
  resolutionsForServer,
  parseQualityPreference,
  isAdaptive,
  type QualityPreference,
} from '@/utils/pickSource'

/** 'sub' | 'dub', or a provider locale tag (ja-JP, en-US ...) when the provider reports one. */
type AudioMode = string
interface ParsedSubtitleCue {
  start: number
  end: number
  text: string
}

const subtitleFontFamilies: Record<SubtitleFontFamily, string> = {
  system: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  inter: "'Inter', system-ui, sans-serif",
  display: "'Space Grotesk', 'Inter', system-ui, sans-serif",
  mono: "'JetBrains Mono', ui-monospace, monospace",
  serif: "Georgia, 'Times New Roman', serif",
}

function disableNativeTextTracks(video: HTMLVideoElement | null) {
  if (!video) return
  Array.from(video.textTracks).forEach((track) => {
    track.mode = 'disabled'
  })
}

// Helper to create proxy URL for HLS streaming via embedded video server
function createProxyUrl(videoServer: VideoServerUrls, url: string, referrer?: string): string {
  const referrerParam = referrer ? `&referrer=${encodeURIComponent(referrer)}` : ''
  return `${videoServer.proxy_base_url}?token=${videoServer.token}&url=${encodeURIComponent(url)}${referrerParam}`
}

// Helper to create HLS manifest rewriting URL (rewrites segment URLs to go through /proxy)
// Used for native HLS playback on Android where HLS.js MSE fails
function createHlsProxyUrl(
  videoServer: VideoServerUrls,
  m3u8Url: string,
  referrer?: string
): string {
  const baseUrl = videoServer.proxy_base_url.replace(/\/proxy$/, '')
  const referrerParam = referrer ? `&referrer=${encodeURIComponent(referrer)}` : ''
  return `${baseUrl}/hls?token=${videoServer.token}&url=${encodeURIComponent(m3u8Url)}${referrerParam}`
}

function createPlayableHlsUrl(
  videoServer: VideoServerUrls,
  m3u8Url: string,
  referrer?: string
): string {
  if (m3u8Url.startsWith(`http://127.0.0.1:${videoServer.port}/`)) {
    return m3u8Url
  }
  return createHlsProxyUrl(videoServer, m3u8Url, referrer)
}

/** Default audio: Japanese with subtitles (sub, or a Japanese locale), else the first offered. */
export function defaultAudioMode(modes: AudioMode[]): AudioMode | undefined {
  return (
    modes.find((m) => m === 'sub') ??
    modes.find((m) => m === 'ja-JP') ??
    modes.find((m) => m.toLowerCase().startsWith('ja')) ??
    modes[0]
  )
}

function sourceAudioMode(source: VideoSource): AudioMode | null {
  if (source.audio_locale) return source.audio_locale
  if (!source.audio_type) return null
  return source.audio_type.toLowerCase().includes('dub') ? 'dub' : 'sub'
}

function parseSubtitleTime(value: string): number {
  const parts = value.trim().replace(',', '.').split(':')
  const seconds = Number.parseFloat(parts.pop() || '0')
  const minutes = Number.parseFloat(parts.pop() || '0')
  const hours = Number.parseFloat(parts.pop() || '0')
  return hours * 3600 + minutes * 60 + seconds
}

function cleanSubtitleText(value: string): string {
  let withoutTags = ''
  let insideTag = false

  for (const char of value) {
    if (char === '<') {
      insideTag = true
      continue
    }
    if (char === '>') {
      insideTag = false
      continue
    }
    if (!insideTag) {
      withoutTags += char
    }
  }

  return withoutTags
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, value) => {
      const normalized = value.toLowerCase()
      if (normalized === 'amp') return '&'
      if (normalized === 'lt') return '<'
      if (normalized === 'gt') return '>'
      if (normalized === 'quot') return '"'
      if (normalized === 'apos') return "'"
      if (normalized === 'nbsp') return ' '

      const codePoint = normalized.startsWith('#x')
        ? Number.parseInt(normalized.slice(2), 16)
        : Number.parseInt(normalized.slice(1), 10)
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : entity
    })
    .trim()
}

function parseVtt(text: string): ParsedSubtitleCue[] {
  return text
    .replace(/^\uFEFF/, '')
    .split(/\n\s*\n/)
    .flatMap((block) => {
      const lines = block.trim().split(/\r?\n/).filter(Boolean)
      const timeIndex = lines.findIndex((line) => line.includes('-->'))
      if (timeIndex === -1) return []
      const [startRaw, endRaw] = lines[timeIndex]!.split('-->').map(
        (part) => part.trim().split(/\s+/)[0]
      )
      if (!startRaw || !endRaw) return []
      const cueText = cleanSubtitleText(lines.slice(timeIndex + 1).join('\n'))
      if (!cueText) return []
      return [{ start: parseSubtitleTime(startRaw), end: parseSubtitleTime(endRaw), text: cueText }]
    })
}

interface Episode {
  id: string
  number: number
  title?: string
  thumbnail?: string
}

interface VideoPlayerProps {
  sources: VideoSource[]
  mediaId?: string
  episodeId?: string
  animeTitle?: string
  episodeTitle?: string
  currentEpisode?: number
  totalEpisodes?: number
  episodes?: Episode[]
  subtitles?: Subtitle[]
  onNextEpisode?: () => void
  onPreviousEpisode?: () => void
  onEpisodeSelect?: (episodeId: string) => void
  onGoBack?: () => void
  onProgress?: (time: number) => void
  initialTime?: number
  disableSeeking?: boolean
  isLegacyTsDownload?: boolean
  autoPlay?: boolean
  posterUrl?: string
}

export function VideoPlayer({
  sources,
  mediaId,
  episodeId,
  animeTitle,
  episodeTitle,
  currentEpisode,
  episodes,
  subtitles = [],
  onNextEpisode,
  onPreviousEpisode,
  onEpisodeSelect,
  onGoBack,
  onProgress,
  initialTime = 0,
  disableSeeking = false,
  isLegacyTsDownload = false,
  autoPlay = true,
  posterUrl,
}: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const hlsRef = useRef<Hls | null>(null)
  const dashRef = useRef<DashHandle | null>(null)
  const mpegtsRef = useRef<ReturnType<typeof mpegts.createPlayer> | null>(null)
  const sidebarEpisodeRef = useRef<HTMLDivElement>(null)
  // Tracks when the episode first hit the completion threshold (for auto-delete cooldown)
  const completedAtRef = useRef<number | null>(null)

  // Get settings from stores
  const playerSettings = usePlayerStore((state) => state.settings)
  const markWatchedThreshold = useSettingsStore((state) => state.markWatchedThreshold)
  const defaultVolume = useSettingsStore((state) => state.defaultVolume)
  const autoDeleteWatched = useSettingsStore((state) => state.autoDeleteWatched)
  const incognito = useIncognitoStore((s) => s.on)

  // Get updateSettings from playerStore for persisting volume
  const updatePlayerSettings = usePlayerStore((state) => state.updateSettings)

  // Reset completion tracking when episode changes
  useEffect(() => {
    completedAtRef.current = null
  }, [episodeId])

  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  // Initialize from playerStore (persisted) or fall back to defaultVolume for new users
  const [volume, setVolume] = useState(playerSettings.volume ?? defaultVolume)
  const [isMuted, setIsMuted] = useState(playerSettings.muted ?? false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [isPiP, setIsPiP] = useState(false)
  const [showControls, setShowControls] = useState(true)
  const [loading, setLoading] = useState(true)
  const [buffering, setBuffering] = useState(false)
  const [isSeeking, setIsSeeking] = useState(false)
  const [retryKey, setRetryKey] = useState(0)
  const [bufferedPercentage, setBufferedPercentage] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [showNextEpisodeOverlay, setShowNextEpisodeOverlay] = useState(false)
  const [countdown, setCountdown] = useState(3)

  // Progress bar hover preview state (time only - no thumbnails to avoid excessive requests)
  const [hoverPreview, setHoverPreview] = useState<{
    visible: boolean
    x: number
    time: number
  }>({ visible: false, x: 0, time: 0 })
  const progressBarRef = useRef<HTMLDivElement>(null)

  // Skip indicator state for stacking +10/-10 feature
  const [skipAmount, setSkipAmount] = useState<{
    direction: 'forward' | 'backward'
    amount: number
  } | null>(null)
  const skipTimeoutRef = useRef<number | null>(null)

  // Volume indicator state for visual feedback
  const [volumeIndicator, setVolumeIndicator] = useState<{
    level: number
    direction: 'up' | 'down'
  } | null>(null)
  const volumeIndicatorTimeoutRef = useRef<number | null>(null)

  // Performance: Throttle time updates to prevent frame drops
  const lastTimeUpdateRef = useRef(0)
  const lastBufferUpdateRef = useRef(0)

  // Auto-hide controls timer for fullscreen mode
  const hideControlsTimerRef = useRef<number | null>(null)

  // Video fit mode: contain (letterbox), cover (crop to fill), fill (stretch)
  const [videoFitMode, setVideoFitMode] = useState<'contain' | 'cover' | 'fill'>(
    playerSettings.videoFitMode ?? 'contain'
  )

  const cycleVideoFit = () => {
    const modes: Array<'contain' | 'cover' | 'fill'> = ['contain', 'cover', 'fill']
    const next = modes[(modes.indexOf(videoFitMode) + 1) % modes.length]
    setVideoFitMode(next)
    updatePlayerSettings({ videoFitMode: next })
  }

  const fitModeLabel =
    videoFitMode === 'contain' ? 'FIT' : videoFitMode === 'cover' ? 'FILL' : 'STRETCH'

  // PiP store for entering mini player mode
  const enterPip = usePipStore((state) => state.enterPip)
  const closePipStore = usePipStore((state) => state.closePip)
  const pipIsActive = usePipStore((state) => state.isActive)
  const navigatePip = useNavigate()

  const [selectedServer, setSelectedServer] = useState(0)
  // Quality preference as a structured value - 'Auto' / 'best' / 'worst' / number
  // Persisted to playerStore.preferredQuality; parsed defensively to tolerate
  // legacy string values ("720p", "1080p") written by pre-v1.3 builds.
  const [qualityPref, setQualityPref] = useState<QualityPreference>(
    parseQualityPreference(playerSettings.preferredQuality)
  )
  // HLS variant heights discovered at playback time (adaptive sources only).
  // Empty for fixed-MP4 sources; those expose resolutions via sources[] instead.
  const [hlsLevels, setHlsLevels] = useState<number[]>([])
  const [videoServer, setVideoServer] = useState<VideoServerUrls | null>(null)

  // Start with full-width video; users can open the episode rail when needed.
  const [showSidebar, setShowSidebar] = useState(false)
  const [showShortcutsHint, setShowShortcutsHint] = useState(true)
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false)
  const [audioMenuOpen, setAudioMenuOpen] = useState(false)
  const [subtitleMenuOpen, setSubtitleMenuOpen] = useState(false)
  const [serverMenuOpen, setServerMenuOpen] = useState(false)
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false)
  const [selectedSubtitleUrl, setSelectedSubtitleUrl] = useState('off')
  const [subtitleCues, setSubtitleCues] = useState<ParsedSubtitleCue[]>([])
  const [subtitleClock, setSubtitleClock] = useState(0)

  // Progress bar drag state
  const [isDragging, setIsDragging] = useState(false)

  const [selectedAudioMode, setSelectedAudioMode] = useState<AudioMode>('sub')
  const audioModes = useMemo(() => {
    const out: AudioMode[] = []
    for (const source of sources) {
      const mode = sourceAudioMode(source)
      if (mode && !out.includes(mode)) out.push(mode)
    }
    return out
  }, [sources])
  const playbackSources = useMemo(
    () =>
      audioModes.length > 0
        ? sources.filter((source) => {
            const mode = sourceAudioMode(source)
            return !mode || mode === selectedAudioMode
          })
        : sources,
    [sources, audioModes, selectedAudioMode]
  )
  const availableSourceSetKey = useMemo(
    () => sources.map((source) => `${source.server}:${source.url}`).join('|'),
    [sources]
  )
  const sourceSetKey = useMemo(
    () => playbackSources.map((source) => `${source.server}:${source.url}`).join('|'),
    [playbackSources]
  )

  useEffect(() => {
    const defaultMode = defaultAudioMode(audioModes)
    if (defaultMode) setSelectedAudioMode(defaultMode)
    // Reset to the preferred audio mode only when the episode/source set changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodeId, availableSourceSetKey])

  useEffect(() => {
    // Same default, not audioModes[0]: both effects run in one commit, and the first
    // mode (e.g. KAA's en-US) used to overwrite the Japanese default set just above.
    if (audioModes.length > 0 && !audioModes.includes(selectedAudioMode)) {
      setSelectedAudioMode(defaultAudioMode(audioModes)!)
    }
  }, [audioModes, selectedAudioMode])

  useEffect(() => {
    setSelectedServer(0)
  }, [episodeId, sourceSetKey])

  // Group sources by server (memoized to prevent unnecessary recalculations)
  const serverGroups = useMemo(() => {
    return playbackSources.reduce(
      (acc, source, index) => {
        const serverName = source.server || `Server ${index + 1}`
        if (!acc[serverName]) {
          acc[serverName] = []
        }
        acc[serverName].push({ ...source, originalIndex: index })
        return acc
      },
      {} as Record<string, Array<VideoSource & { originalIndex: number }>>
    )
  }, [playbackSources])

  const servers = useMemo(() => Object.keys(serverGroups), [serverGroups])
  const currentServerSources = useMemo(
    () => serverGroups[servers[selectedServer]] || [],
    [serverGroups, servers, selectedServer]
  )

  // The concrete VideoSource actually fed to the video element. For adaptive
  // HLS this is the master playlist (HLS.js picks levels internally); for
  // fixed MP4 it is the exact variant matching qualityPref.
  const currentSource = useMemo(() => {
    const serverName = servers[selectedServer]
    if (!serverName) return undefined
    return pickSource(playbackSources, serverName, qualityPref)
  }, [playbackSources, servers, selectedServer, qualityPref])

  // Fixed-variant resolutions available on the currently selected server.
  // UI uses this to render quality options for non-HLS sources; adaptive
  // HLS servers rely on hlsLevels populated by the MANIFEST_PARSED event.
  const fixedResolutions = useMemo(
    () =>
      servers[selectedServer] ? resolutionsForServer(playbackSources, servers[selectedServer]) : [],
    [playbackSources, servers, selectedServer]
  )

  const subtitleTracks = useMemo(() => {
    const seen = new Set<string>()
    const out: Subtitle[] = []
    const candidateSubtitles = currentSource?.subtitles?.length
      ? currentSource.subtitles
      : subtitles
    for (const sub of candidateSubtitles) {
      const label = sub.label || sub.language || ''
      if (!sub.url || /thumbnail/i.test(`${label} ${sub.url}`)) continue
      const key = label.toLowerCase().trim() || sub.url
      if (seen.has(key)) continue
      seen.add(key)
      const shouldProxySubtitle =
        videoServer &&
        /^https?:\/\//i.test(sub.url) &&
        !sub.url.startsWith(`http://127.0.0.1:${videoServer.port}/`)
      out.push({
        ...sub,
        url: shouldProxySubtitle
          ? createProxyUrl(videoServer, sub.url, currentSource?.referrer)
          : sub.url,
      })
    }
    return out
  }, [currentSource?.subtitles, currentSource?.referrer, subtitles, videoServer])

  useEffect(() => {
    if (selectedServer >= servers.length) setSelectedServer(0)
  }, [selectedServer, servers.length])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return

    const disable = () => disableNativeTextTracks(video)
    disable()
    video.textTracks.addEventListener?.('addtrack', disable)
    video.textTracks.addEventListener?.('change', disable)

    return () => {
      video.textTracks.removeEventListener?.('addtrack', disable)
      video.textTracks.removeEventListener?.('change', disable)
    }
  }, [currentSource?.url, selectedSubtitleUrl])

  useEffect(() => {
    const englishTrack = subtitleTracks.find((track) => {
      const language = (track.language || '').toLowerCase().trim()
      const label = (track.label || '').toLowerCase()
      return (
        language === 'en' ||
        language === 'eng' ||
        language.startsWith('en-') ||
        language.includes('english') ||
        label.includes('english')
      )
    })
    setSelectedSubtitleUrl(englishTrack?.url || 'off')
  }, [currentSource?.url, subtitleTracks])

  useEffect(() => {
    if (
      selectedSubtitleUrl !== 'off' &&
      !subtitleTracks.some((track) => track.url === selectedSubtitleUrl)
    ) {
      setSelectedSubtitleUrl('off')
    }
  }, [subtitleTracks, selectedSubtitleUrl])

  const selectedSubtitleLabel = useMemo(() => {
    if (selectedSubtitleUrl === 'off') return 'CC Off'
    const track = subtitleTracks.find((sub) => sub.url === selectedSubtitleUrl)
    return track?.label || track?.language || 'Subtitles'
  }, [selectedSubtitleUrl, subtitleTracks])

  useEffect(() => {
    let cancelled = false
    setSubtitleCues([])
    if (selectedSubtitleUrl === 'off') return

    fetch(selectedSubtitleUrl)
      .then((response) => response.text())
      .then((text) => {
        if (!cancelled) setSubtitleCues(parseVtt(text))
      })
      .catch((err) => console.warn('[VideoPlayer] Failed to load subtitles:', err))

    return () => {
      cancelled = true
    }
  }, [selectedSubtitleUrl])

  const activeSubtitleText = useMemo(() => {
    if (selectedSubtitleUrl === 'off') return ''
    return (
      subtitleCues.find((cue) => subtitleClock >= cue.start && subtitleClock <= cue.end)?.text || ''
    )
  }, [selectedSubtitleUrl, subtitleCues, subtitleClock])

  useEffect(() => {
    if (selectedSubtitleUrl === 'off') return
    const interval = window.setInterval(() => {
      const video = videoRef.current
      if (video) setSubtitleClock(video.currentTime)
    }, 200)
    return () => window.clearInterval(interval)
  }, [selectedSubtitleUrl])

  // Unified quality options exposed to the UI. Label '' is the 'Auto' entry.
  const availableQualities = useMemo(() => {
    const out = ['Auto']
    const seen = new Set<number>()
    for (const h of hlsLevels)
      if (!seen.has(h)) {
        seen.add(h)
        out.push(`${h}p`)
      }
    for (const h of fixedResolutions)
      if (!seen.has(h)) {
        seen.add(h)
        out.push(`${h}p`)
      }
    return out
  }, [hlsLevels, fixedResolutions])

  // The display label for the currently-selected quality preference.
  const selectedQuality = useMemo(() => {
    if (qualityPref === 'Auto') return 'Auto'
    if (qualityPref === 'best' || qualityPref === 'worst') return qualityPref
    return `${qualityPref}p`
  }, [qualityPref])

  const playbackSpeedOptions = useMemo(() => [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2], [])

  const selectedPlaybackSpeedLabel = useMemo(
    () =>
      `${playerSettings.playbackSpeed.toFixed(playerSettings.playbackSpeed % 1 === 0 ? 1 : 2)}x`,
    [playerSettings.playbackSpeed]
  )

  // Load video server info on mount
  useEffect(() => {
    getVideoServerInfo()
      .then(setVideoServer)
      .catch((err) => console.error('Failed to get video server info:', err))
  }, [])

  // Initialize HLS and load video
  const hasSources = sources.length > 0
  useEffect(() => {
    const video = videoRef.current
    if (!video || !hasSources) return

    if (!currentSource || !currentSource.url) {
      // Defer setState to avoid synchronous setState in effect body
      const timeoutId = setTimeout(() => {
        setError('No video source available')
        setLoading(false)
      }, 0)
      return () => clearTimeout(timeoutId)
    }

    const videoListenerCleanups: Array<() => void> = []
    const addVideoListener = (type: string, listener: EventListener) => {
      video.addEventListener(type, listener)
      videoListenerCleanups.push(() => video.removeEventListener(type, listener))
    }

    const loadVideo = async () => {
      setLoading(true)
      setError(null)

      try {
        // CRITICAL: Clean up previous video source before loading new one
        // This prevents double audio when switching between sources
        video.pause()
        if (hlsRef.current) {
          hlsRef.current.destroy()
          hlsRef.current = null
        }
        if (mpegtsRef.current) {
          mpegtsRef.current.destroy()
          mpegtsRef.current = null
        }
        if (dashRef.current) {
          void dashRef.current.destroy()
          dashRef.current = null
        }
        video.removeAttribute('src')
        video.load() // Reset the video element

        // Wait for video server to be ready
        if (!videoServer) {
          setLoading(true)
          return // Will retry when videoServer becomes available
        }

        // Check if this is actually an HLS stream by looking at the URL
        const isActuallyHls =
          currentSource.url.toLowerCase().includes('.m3u8') ||
          currentSource.url.toLowerCase().includes('m3u8')
        if (isLegacyTsDownload && !mpegts.isSupported()) {
          setError('Downloaded MPEG-TS playback is not supported on this device')
          setLoading(false)
          return
        }

        if (isLegacyTsDownload) {
          const player = mpegts.createPlayer({
            type: 'mpegts',
            isLive: false,
            url: currentSource.url,
          })
          mpegtsRef.current = player

          player.on(mpegts.Events.ERROR, (errorType, errorDetail) => {
            console.error('[VideoPlayer] MPEG-TS playback error:', errorType, errorDetail)
            setError(`Downloaded video error: ${errorDetail || errorType}`)
            setLoading(false)
          })
          player.attachMediaElement(video)
          player.load()

          if (autoPlay) {
            Promise.resolve(player.play()).catch((playError: unknown) => {
              console.warn('[VideoPlayer] MPEG-TS autoplay failed:', playError)
            })
          }
        } else if (isDashUrl(currentSource.url)) {
          // DASH (hstream): shaka, every request routed through /proxy.
          let cancelled = false
          videoListenerCleanups.push(() => {
            cancelled = true
          })
          try {
            const handle = await attachDash(video, currentSource.url, {
              videoServer,
              referrer: currentSource.referrer,
              startTime: initialTime,
            })
            if (cancelled) {
              void handle.destroy()
              return
            }
            dashRef.current = handle
            setLoading(false)
            if (autoPlay) {
              video.play().catch((e) => console.error('Autoplay failed:', e))
            }
          } catch (dashError) {
            if (cancelled) return
            console.error('[VideoPlayer] DASH load failed:', dashError)
            const code = (dashError as { code?: number })?.code
            setError(
              code ? `Failed to load DASH stream (error ${code})` : 'Failed to load DASH stream'
            )
            setLoading(false)
          }
        } else if (isActuallyHls && Hls.isSupported()) {
          // HLS.js already cleaned up at the start of loadVideo, create new instance
          const hls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            debug: false, // Disable debug logs for performance
            maxBufferLength: 60, // Buffer 60 seconds ahead for smoother playback
            maxMaxBufferLength: 600, // Max 10 minutes buffer
            maxBufferSize: 120 * 1000 * 1000, // 120 MB buffer for high-bitrate videos
            maxBufferHole: 0.5, // Allow small gaps
            highBufferWatchdogPeriod: 2, // Check buffer health every 2s
            nudgeMaxRetry: 5,
            // Increased timeouts for large files and slower connections
            manifestLoadingTimeOut: 30000, // 30 seconds for manifest
            manifestLoadingMaxRetry: 3,
            levelLoadingTimeOut: 30000, // 30 seconds for level playlists
            levelLoadingMaxRetry: 3,
            fragLoadingTimeOut: 60000, // 60 seconds for fragments (large segments)
            fragLoadingMaxRetry: 5,
            // Resume by starting the load at the saved position. Seeking from
            // MANIFEST_PARSED races the first fragment load (and the quality
            // switch below) and could leave playback at 0 or stuck buffering.
            startPosition: initialTime > 0 ? initialTime : -1,
          })

          hlsRef.current = hls

          // Load the local rewritten manifest so relative variant playlists are
          // resolved against the upstream CDN before requests hit /proxy.
          hls.loadSource(
            createPlayableHlsUrl(videoServer, currentSource.url, currentSource.referrer)
          )
          hls.attachMedia(video)

          hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
            setLoading(false)

            // Capture HLS variant heights discovered at manifest parse time.
            // These feed the quality dropdown alongside any fixed-variant
            // resolutions from sources[] (dedup happens in the UI memo).
            const heights = data.levels.map((level) => level.height).filter((h) => h > 0)
            setHlsLevels(heights)

            // Apply preferred quality now that levels are known. pickSource
            // would have returned the HLS master (adaptive) for qualityPref
            // 'Auto'; for an explicit numeric preference we need to tell
            // HLS.js which variant to lock to. loadLevel (not currentLevel)
            // picks the level for the first load; currentLevel forces an
            // immediate switch that flushes the buffer mid-startup.
            if (typeof qualityPref === 'number') {
              const idx = data.levels.findIndex((lvl) => lvl.height === qualityPref)
              if (idx !== -1) hls.loadLevel = idx
            } else if (qualityPref === 'best') {
              const maxIdx = data.levels.reduce(
                (best, lvl, i) => (lvl.height > data.levels[best].height ? i : best),
                0
              )
              hls.loadLevel = maxIdx
            } else if (qualityPref === 'worst') {
              const minIdx = data.levels.reduce(
                (worst, lvl, i) => (lvl.height < data.levels[worst].height ? i : worst),
                0
              )
              hls.loadLevel = minIdx
            }
            // 'Auto' needs nothing: ABR is the default.

            if (autoPlay) {
              video.play().catch((e) => console.error('Autoplay failed:', e))
            }
          })

          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (data.fatal) {
              switch (data.type) {
                case Hls.ErrorTypes.NETWORK_ERROR:
                  // If HLS.js cannot parse/load the playlist, let WebKit try
                  // native HLS with the rewritten manifest. Do not proxy an
                  // m3u8 through /proxy as direct video; it just buffers.
                  if (
                    (data.details === 'manifestLoadError' ||
                      data.details === 'manifestParsingError') &&
                    videoServer
                  ) {
                    hls.destroy()
                    hlsRef.current = null

                    video.src = createPlayableHlsUrl(
                      videoServer,
                      currentSource.url,
                      currentSource.referrer
                    )
                    setLoading(false)

                    if (autoPlay) {
                      video.play().catch(() => {})
                    }

                    if (initialTime > 0) {
                      video.currentTime = initialTime
                    }
                  } else {
                    setError(`Network error: ${data.details}`)
                    hls.startLoad()
                  }
                  break
                case Hls.ErrorTypes.MEDIA_ERROR:
                  // bufferAddCodecError means MediaSource rejected the codec tuple.
                  // Native HLS bypasses MSE and uses WebKit's media pipeline instead.
                  if (
                    videoServer &&
                    (isAndroid() ||
                      (data.details === 'bufferAddCodecError' &&
                        video.canPlayType('application/vnd.apple.mpegurl') !== ''))
                  ) {
                    console.log(
                      '[VideoPlayer] HLS.js media codec error, falling back to native HLS'
                    )
                    hls.destroy()
                    hlsRef.current = null

                    const hlsUrl = createPlayableHlsUrl(
                      videoServer,
                      currentSource.url,
                      currentSource.referrer
                    )
                    setError(null)

                    const handleNativeLoaded = () => {
                      setLoading(false)
                      if (initialTime > 0) {
                        video.currentTime = initialTime
                      }
                      if (autoPlay) {
                        video.play().catch(() => {})
                      }
                      video.removeEventListener('loadedmetadata', handleNativeLoaded)
                    }
                    addVideoListener('loadedmetadata', handleNativeLoaded)
                    video.src = hlsUrl
                  } else {
                    setError(`Media error: ${data.details}`)
                    hls.recoverMediaError()
                  }
                  break
                default:
                  // On Android, any fatal HLS.js error should fall back to native HLS
                  if (isAndroid() && videoServer) {
                    console.log(
                      '[VideoPlayer] HLS.js fatal error on Android, falling back to native HLS:',
                      data.details
                    )
                    hls.destroy()
                    hlsRef.current = null

                    const hlsUrl2 = createPlayableHlsUrl(
                      videoServer,
                      currentSource.url,
                      currentSource.referrer
                    )
                    video.src = hlsUrl2
                    setError(null)

                    const handleNativeLoaded2 = () => {
                      setLoading(false)
                      if (initialTime > 0) {
                        video.currentTime = initialTime
                      }
                      if (autoPlay) {
                        video.play().catch(() => {})
                      }
                      video.removeEventListener('loadedmetadata', handleNativeLoaded2)
                    }
                    addVideoListener('loadedmetadata', handleNativeLoaded2)
                  } else {
                    setError(`Fatal error: ${data.details}`)
                    setLoading(false)
                  }
                  break
              }
            }
          })
        } else if (
          isActuallyHls &&
          (video.canPlayType('application/vnd.apple.mpegurl') || isAndroid())
        ) {
          // Native HLS support (Safari, Android) - only for actual HLS streams
          // Android's MediaPlayer has built-in HLS support but needs rewritten manifest
          // so segment URLs go through our proxy (which adds Referer headers).
          // Note: On Android, this branch is only reached if Hls.isSupported() is false
          // (rare). The primary Android path is HLS.js with error-handler fallback above.
          video.src = createPlayableHlsUrl(videoServer, currentSource.url, currentSource.referrer)

          // Seek to initial time when metadata is loaded
          const handleLoadedMetadata = () => {
            setLoading(false)
            if (initialTime > 0) {
              video.currentTime = initialTime
            }

            if (autoPlay) {
              video.play().catch(() => {})
            }

            video.removeEventListener('loadedmetadata', handleLoadedMetadata)
          }

          addVideoListener('loadedmetadata', handleLoadedMetadata)
        } else {
          // Direct MP4 playback (including downloaded videos and remote non-HLS)
          let videoUrl = currentSource.url
          if (
            videoServer &&
            currentSource.url.startsWith('http') &&
            !currentSource.url.includes('127.0.0.1')
          ) {
            // Remote URL - proxy through video server
            videoUrl = createProxyUrl(videoServer, currentSource.url, currentSource.referrer)
          }

          video.src = videoUrl

          // Handle video errors
          const handleError = (e: Event) => {
            const videoEl = e.target as HTMLVideoElement
            const error = videoEl.error
            if (error && error.code !== MediaError.MEDIA_ERR_NETWORK) {
              setError(`Video error: ${error.message || 'Unknown error'}`)
            }
          }
          addVideoListener('error', handleError)

          // Handle successful loading
          const handleCanPlay = () => {
            setLoading(false)
          }
          addVideoListener('canplay', handleCanPlay)

          setLoading(false)

          // Seek to initial time when metadata is loaded
          const handleLoadedMetadata = () => {
            if (initialTime > 0) {
              video.currentTime = initialTime
            }

            if (autoPlay) {
              video.play().catch(() => {})
            }

            video.removeEventListener('loadedmetadata', handleLoadedMetadata)
          }

          addVideoListener('loadedmetadata', handleLoadedMetadata)
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load video')
        setLoading(false)
      }
    }

    loadVideo()

    return () => {
      // Thorough cleanup to prevent double audio
      if (hlsRef.current) {
        hlsRef.current.destroy()
        hlsRef.current = null
      }
      if (mpegtsRef.current) {
        mpegtsRef.current.destroy()
        mpegtsRef.current = null
      }
      if (dashRef.current) {
        void dashRef.current.destroy()
        dashRef.current = null
      }
      for (const cleanup of videoListenerCleanups) cleanup()
      // Also clean up direct video sources
      if (video) {
        video.pause()
        video.removeAttribute('src')
        video.load()
      }
    }
    // currentSource fields as primitive deps avoid re-running when the
    // memoized object reference changes but playback inputs do not, e.g. the
    // watch page replacing a quick source list with the full one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selectedServer,
    hasSources,
    videoServer,
    currentSource?.url,
    currentSource?.referrer,
    isLegacyTsDownload,
    retryKey,
  ])

  // Close MiniPlayer when VideoPlayer starts playing (user navigated to /watch manually)
  useEffect(() => {
    if (pipIsActive) {
      closePipStore()
    }
  }, [sources]) // eslint-disable-line react-hooks/exhaustive-deps

  // Apply playback speed from settings
  useEffect(() => {
    const video = videoRef.current
    if (!video) return

    video.playbackRate = playerSettings.playbackSpeed
  }, [playerSettings.playbackSpeed])

  // Apply persisted volume and muted state on first load
  useEffect(() => {
    const video = videoRef.current
    if (!video) return

    // Apply persisted volume from playerStore
    video.volume = playerSettings.volume ?? defaultVolume
    video.muted = playerSettings.muted ?? false
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []) // Only run on mount

  // Register MediaSession for OS-level audio routing (Bluetooth, AirPlay, media keys)
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const video = videoRef.current

    // Incognito: Now Playing shows nothing about what plays; media keys still work.
    navigator.mediaSession.metadata = new MediaMetadata(
      incognito
        ? { title: 'Otaku' }
        : {
            title: currentEpisode != null ? `Episode ${currentEpisode}` : 'Playing',
            artist: animeTitle || undefined,
          }
    )

    navigator.mediaSession.setActionHandler('play', () => video?.play().catch(() => {}))
    navigator.mediaSession.setActionHandler('pause', () => video?.pause())
    navigator.mediaSession.setActionHandler(
      'seekbackward',
      disableSeeking || !video
        ? null
        : () => {
            video.currentTime = Math.max(0, video.currentTime - 10)
          }
    )
    navigator.mediaSession.setActionHandler(
      'seekforward',
      disableSeeking || !video
        ? null
        : () => {
            video.currentTime = Math.min(video.duration || 0, video.currentTime + 10)
          }
    )
    navigator.mediaSession.setActionHandler('previoustrack', () => onPreviousEpisode?.())
    navigator.mediaSession.setActionHandler('nexttrack', () => onNextEpisode?.())

    return () => {
      navigator.mediaSession.metadata = null
      navigator.mediaSession.setActionHandler('play', null)
      navigator.mediaSession.setActionHandler('pause', null)
      navigator.mediaSession.setActionHandler('seekbackward', null)
      navigator.mediaSession.setActionHandler('seekforward', null)
      navigator.mediaSession.setActionHandler('previoustrack', null)
      navigator.mediaSession.setActionHandler('nexttrack', null)
    }
  }, [animeTitle, currentEpisode, disableSeeking, onNextEpisode, onPreviousEpisode, incognito])

  // Video event handlers
  useEffect(() => {
    const video = videoRef.current
    if (!video) return

    const handlePlay = () => {
      setIsPlaying(true)
      setBuffering(false)
    }
    const handlePlaying = () => {
      setLoading(false)
      setBuffering(false)
    }
    const handlePause = () => setIsPlaying(false)
    const handleTimeUpdate = () => {
      const now = Date.now()
      setSubtitleClock(video.currentTime)
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        setBuffering(false)
      }

      // Throttle to max 2 updates per second to prevent frame drops
      if (now - lastTimeUpdateRef.current < 500) return
      lastTimeUpdateRef.current = now

      setCurrentTime(video.currentTime)
      onProgress?.(video.currentTime)

      // Update buffered percentage only every 2 seconds
      if (
        now - lastBufferUpdateRef.current >= 2000 &&
        video.buffered.length > 0 &&
        video.duration > 0
      ) {
        lastBufferUpdateRef.current = now
        const bufferedEnd = video.buffered.end(video.buffered.length - 1)
        const percentage = (bufferedEnd / video.duration) * 100
        setBufferedPercentage(percentage)
      }
    }
    const handleDurationChange = () => setDuration(video.duration)
    const handleVolumeChange = () => {
      setVolume(video.volume)
      setIsMuted(video.muted)
    }
    const handleWaiting = () => {
      setBuffering(true)
    }
    const handleCanPlay = () => {
      setLoading(false)
      setBuffering(false)
    }
    const handleLoadedData = () => {
      setLoading(false)
      setBuffering(false)
    }
    const handleProgress = () => {
      // Update buffered percentage (throttled in handleTimeUpdate now)
      // No-op here to reduce event handler overhead
    }
    const handleEnded = () => {
      // Always show the end-of-episode overlay
      setShowNextEpisodeOverlay(true)
      setCountdown(5)
    }

    video.addEventListener('play', handlePlay)
    video.addEventListener('playing', handlePlaying)
    video.addEventListener('pause', handlePause)
    video.addEventListener('timeupdate', handleTimeUpdate)
    video.addEventListener('durationchange', handleDurationChange)
    video.addEventListener('volumechange', handleVolumeChange)
    video.addEventListener('ended', handleEnded)
    video.addEventListener('waiting', handleWaiting)
    video.addEventListener('canplay', handleCanPlay)
    video.addEventListener('canplaythrough', handleCanPlay)
    video.addEventListener('loadeddata', handleLoadedData)
    video.addEventListener('progress', handleProgress)

    return () => {
      video.removeEventListener('play', handlePlay)
      video.removeEventListener('playing', handlePlaying)
      video.removeEventListener('pause', handlePause)
      video.removeEventListener('timeupdate', handleTimeUpdate)
      video.removeEventListener('durationchange', handleDurationChange)
      video.removeEventListener('volumechange', handleVolumeChange)
      video.removeEventListener('ended', handleEnded)
      video.removeEventListener('waiting', handleWaiting)
      video.removeEventListener('canplay', handleCanPlay)
      video.removeEventListener('canplaythrough', handleCanPlay)
      video.removeEventListener('loadeddata', handleLoadedData)
      video.removeEventListener('progress', handleProgress)
    }
  }, [onProgress])

  // Resume functionality is now handled via initialTime prop passed from watch.tsx
  // This ensures the video seeks to the saved position as soon as it loads,
  // avoiding race conditions between source loading and progress loading

  // Handle next episode countdown (only when autoPlayNext is ON and next episode exists)
  // Use array index to determine if there's a next episode, not episode number vs count
  const currentEpisodeIndex = episodes?.findIndex((ep) => ep.number === currentEpisode) ?? -1
  const hasNextEpisode = !!(
    onNextEpisode &&
    episodes &&
    currentEpisodeIndex >= 0 &&
    currentEpisodeIndex < episodes.length - 1
  )

  useEffect(() => {
    if (!showNextEpisodeOverlay) return
    // Only auto-advance when autoPlayNext is enabled and there's a next episode
    if (!playerSettings.autoPlayNext || !hasNextEpisode) return

    if (countdown === 0) {
      // Defer setState to avoid synchronous setState in effect body
      const timeoutId = setTimeout(() => {
        setShowNextEpisodeOverlay(false)
        onNextEpisode?.()
      }, 0)
      return () => clearTimeout(timeoutId)
    }

    const timer = setTimeout(() => {
      setCountdown(countdown - 1)
    }, 1000)

    return () => clearTimeout(timer)
  }, [
    showNextEpisodeOverlay,
    countdown,
    onNextEpisode,
    playerSettings.autoPlayNext,
    hasNextEpisode,
  ])

  // Replay current episode from the beginning
  const handlePlayAgain = () => {
    const video = videoRef.current
    if (!video) return
    setShowNextEpisodeOverlay(false)
    video.currentTime = 0
    video.play().catch(() => {})
  }

  // Enter Picture-in-Picture mini player mode
  const handleEnterPip = () => {
    const video = videoRef.current
    console.log('[VideoPlayer] handleEnterPip called:', {
      video: !!video,
      mediaId,
      episodeId,
      currentEpisode,
      videoServer: !!videoServer,
    })

    if (!video || !mediaId || !episodeId || typeof currentEpisode !== 'number' || !videoServer) {
      console.warn('[VideoPlayer] PiP blocked - missing:', {
        video: !!video,
        mediaId,
        episodeId,
        currentEpisode,
        videoServer: !!videoServer,
      })
      return
    }

    const pipSource = currentSource || currentServerSources[0]
    if (!pipSource) {
      console.warn('[VideoPlayer] PiP blocked - no current source')
      return
    }

    if (isDashUrl(pipSource.url)) {
      console.warn('[VideoPlayer] Mini player does not support DASH streams')
      return
    }

    const isHls = pipSource.url.toLowerCase().includes('.m3u8')
    console.log('[VideoPlayer] Entering PiP:', {
      sourceUrl: pipSource.url,
      isHls,
      currentTime: video.currentTime,
    })

    enterPip({
      sourceUrl: pipSource.url,
      sourceReferrer: pipSource.referrer,
      sourceSubtitles: subtitleTracks,
      sourceSubtitleUrl: selectedSubtitleUrl,
      isHls,
      sources,
      selectedServer,
      videoServer,
      currentTime: video.currentTime,
      duration: video.duration || 0,
      volume: video.volume,
      isMuted: video.muted,
      malId: mediaId,
      episodeId,
      animeTitle: animeTitle || 'Unknown',
      episodeNumber: currentEpisode,
    })

    // Pause video before navigating away to prevent double audio
    video.pause()

    // Navigate to home (not history.back which might go to another /watch URL)
    navigatePip({ to: '/' })
  }

  // Save watch progress periodically and on unmount
  useEffect(() => {
    if (!mediaId || !episodeId || typeof currentEpisode !== 'number') {
      return
    }

    // Pause/hide/unmount saves run later: one from an incognito stretch must not land after it is off.
    const latch = incognitoLatch()

    const saveProgress = async () => {
      const video = videoRef.current
      if (!video || video.currentTime === 0 || video.currentTime < 5) {
        return
      }

      try {
        // Use the mark-as-watched threshold from settings
        const percentComplete = (video.currentTime / video.duration) * 100
        const completed = percentComplete >= markWatchedThreshold

        await saveWatchProgress(
          mediaId,
          episodeId,
          currentEpisode,
          video.currentTime,
          video.duration,
          completed,
          latch.seen()
        )

        // Track when episode first reaches completion threshold
        if (completed && !completedAtRef.current) {
          completedAtRef.current = Date.now()
        }
      } catch {
        // Silently fail - watch progress save is not critical
      }
    }

    const video = videoRef.current

    // Save progress when user leaves the page or closes the app
    const handleBeforeUnload = () => {
      saveProgress()
    }

    // Save progress when tab becomes hidden (user switches tabs)
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        saveProgress()
      }
    }

    // Save progress when video is paused
    const handlePauseSave = () => {
      saveProgress()
    }

    window.addEventListener('beforeunload', handleBeforeUnload)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    video?.addEventListener('pause', handlePauseSave)

    // Save on unmount (when navigating away from player)
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      video?.removeEventListener('pause', handlePauseSave)
      saveProgress()
      latch.stop()

      // Auto-delete with 5-minute cooldown — only after leaving the player
      if (autoDeleteWatched && completedAtRef.current && mediaId && currentEpisode) {
        const elapsed = Date.now() - completedAtRef.current
        const cooldownMs = 5 * 60 * 1000 // 5 minutes
        const remainingMs = Math.max(0, cooldownMs - elapsed)
        const epNum = currentEpisode
        const mId = mediaId
        const title = animeTitle || 'Episode'
        // Schedule deletion after remaining cooldown (or immediately if 5min already passed)
        setTimeout(async () => {
          try {
            await deleteEpisodeDownload(mId, epNum)
            notifySuccess(title, `Episode ${epNum} auto-deleted after watching`, {
              metadata: { media_id: mId },
              native: true,
            })
          } catch {
            // Silently fail if episode wasn't downloaded
          }
        }, remainingMs)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaId, episodeId, currentEpisode])

  // Fullscreen handling
  useEffect(() => {
    const handleFullscreenChange = () => {
      const doc = document as Document & {
        webkitFullscreenElement?: Element
        mozFullScreenElement?: Element
        msFullscreenElement?: Element
      }
      const isFullscreen = !!(
        doc.fullscreenElement ||
        doc.webkitFullscreenElement ||
        doc.mozFullScreenElement ||
        doc.msFullscreenElement
      )
      setIsFullscreen(isFullscreen)
    }

    // Listen to all fullscreen change events (for web/desktop)
    document.addEventListener('fullscreenchange', handleFullscreenChange)
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange)
    document.addEventListener('mozfullscreenchange', handleFullscreenChange)
    document.addEventListener('MSFullscreenChange', handleFullscreenChange)

    // On iOS, listen for Tauri window resize to detect system-gesture fullscreen exits
    // Skip on Android: we manage fullscreen state manually via OtakuBridge
    let unlistenTauri: (() => void) | undefined
    if (isMobile() && !isAndroid()) {
      import('@tauri-apps/api/window')
        .then(({ getCurrentWindow }) => {
          getCurrentWindow()
            .onResized(() => {
              getCurrentWindow().isFullscreen().then(setIsFullscreen)
            })
            .then((unlisten) => {
              unlistenTauri = unlisten
            })
        })
        .catch(() => {})
    }

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange)
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange)
      document.removeEventListener('mozfullscreenchange', handleFullscreenChange)
      document.removeEventListener('MSFullscreenChange', handleFullscreenChange)
      unlistenTauri?.()
    }
  }, [])

  // Picture-in-Picture handling
  useEffect(() => {
    const video = videoRef.current
    if (!video) return

    const handleEnterPiP = () => {
      setIsPiP(true)
      setShowControls(true)
    }

    const handleLeavePiP = () => {
      setIsPiP(false)
    }

    video.addEventListener('enterpictureinpicture', handleEnterPiP)
    video.addEventListener('leavepictureinpicture', handleLeavePiP)

    return () => {
      video.removeEventListener('enterpictureinpicture', handleEnterPiP)
      video.removeEventListener('leavepictureinpicture', handleLeavePiP)
    }
  }, [])

  // Scroll to current episode in sidebar when opened
  useEffect(() => {
    if (showSidebar && sidebarEpisodeRef.current) {
      requestAnimationFrame(() => {
        sidebarEpisodeRef.current?.scrollIntoView({
          behavior: 'instant',
          block: 'center',
        })
      })
    }
  }, [showSidebar])

  // Auto-fade keyboard shortcuts hint after 4 seconds
  useEffect(() => {
    if (!showShortcutsHint) return
    const timer = setTimeout(() => {
      setShowShortcutsHint(false)
    }, 4000)
    return () => clearTimeout(timer)
  }, [showShortcutsHint])

  // Control functions - defined before useEffect that uses them
  const togglePlay = () => {
    const video = videoRef.current
    if (!video) return

    if (video.paused) {
      video.play()
    } else {
      video.pause()
    }
  }

  const toggleMute = () => {
    const video = videoRef.current
    if (!video) return
    video.muted = !video.muted
    // Persist muted state to store
    updatePlayerSettings({ muted: video.muted })
  }

  type FullscreenElement = HTMLDivElement & {
    webkitRequestFullscreen?: () => Promise<void>
    webkitEnterFullscreen?: () => void
    mozRequestFullScreen?: () => void
    msRequestFullscreen?: () => void
  }

  type FullscreenDocument = Document & {
    webkitFullscreenElement?: Element
    mozFullScreenElement?: Element
    msFullscreenElement?: Element
    webkitExitFullscreen?: () => void
    mozCancelFullScreen?: () => void
    msExitFullscreen?: () => void
  }

  // Web Fullscreen API (used on desktop, fallback on mobile)
  const webToggleFullscreen = () => {
    if (!containerRef.current) return

    const elem = containerRef.current as FullscreenElement
    const doc = document as FullscreenDocument

    const isFullscreenNow = !!(
      doc.fullscreenElement ||
      doc.webkitFullscreenElement ||
      doc.mozFullScreenElement ||
      doc.msFullscreenElement
    )

    if (!isFullscreenNow) {
      const enterFs = () => {
        if (elem.requestFullscreen) {
          return elem.requestFullscreen()
        } else if (elem.webkitRequestFullscreen) {
          elem.webkitRequestFullscreen()
          return Promise.resolve()
        } else if (elem.webkitEnterFullscreen) {
          elem.webkitEnterFullscreen()
          return Promise.resolve()
        } else if (elem.mozRequestFullScreen) {
          elem.mozRequestFullScreen()
          return Promise.resolve()
        } else if (elem.msRequestFullscreen) {
          elem.msRequestFullscreen()
          return Promise.resolve()
        }
        return Promise.resolve()
      }
      enterFs()
        .then(() => {
          if (isMobile()) {
            const orient = screen.orientation as ScreenOrientation & {
              lock?: (o: string) => Promise<void>
              unlock?: () => void
            }
            orient
              ?.lock?.('landscape')
              ?.then?.(() => console.log('[VideoPlayer] Orientation locked to landscape'))
              ?.catch?.((err: Error) => console.warn('[VideoPlayer] Orientation lock failed:', err))
          }
        })
        .catch((err: Error) => console.error('Fullscreen error:', err))
    } else {
      if (doc.exitFullscreen) {
        doc.exitFullscreen().catch((err: Error) => console.error('Exit fullscreen error:', err))
      } else if (doc.webkitExitFullscreen) {
        doc.webkitExitFullscreen()
      } else if (doc.mozCancelFullScreen) {
        doc.mozCancelFullScreen()
      } else if (doc.msExitFullscreen) {
        doc.msExitFullscreen()
      }
      if (isMobile()) {
        const orient = screen.orientation as ScreenOrientation & {
          lock?: (o: string) => Promise<void>
          unlock?: () => void
        }
        orient?.unlock?.()
      }
    }
  }

  // Android native bridge fullscreen via @JavascriptInterface in MainActivity.kt
  // Hides system bars (status + navigation) and locks to landscape
  const androidToggleFullscreen = () => {
    const bridge = (
      window as Window & {
        OtakuBridge?: { enterFullscreen: () => void; exitFullscreen: () => void }
      }
    ).OtakuBridge
    if (!bridge) {
      console.warn('[VideoPlayer] OtakuBridge not available, falling back to web fullscreen')
      webToggleFullscreen()
      return
    }

    if (isFullscreen) {
      bridge.exitFullscreen()
      setIsFullscreen(false)
    } else {
      bridge.enterFullscreen()
      setIsFullscreen(true)
    }
  }

  // Dual-path fullscreen: Native bridge on Android (for proper immersive mode),
  // Tauri Window API on iOS, web API on desktop
  const toggleFullscreen = async () => {
    if (isAndroid()) {
      // Android: Use native bridge for immersive mode + orientation lock
      // Web Fullscreen API is broken by RustWebChromeClient.onShowCustomView()
      androidToggleFullscreen()
    } else if (isMobile()) {
      // iOS: Use Tauri API (better iOS integration)
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window')
        const win = getCurrentWindow()
        const newFullscreen = !isFullscreen
        await win.setFullscreen(newFullscreen)
        setIsFullscreen(newFullscreen)
        if (newFullscreen) {
          const orient = screen.orientation as ScreenOrientation & {
            lock?: (o: string) => Promise<void>
            unlock?: () => void
          }
          orient?.lock?.('landscape')?.catch?.(() => {})
        } else {
          const orient = screen.orientation as ScreenOrientation & {
            lock?: (o: string) => Promise<void>
            unlock?: () => void
          }
          orient?.unlock?.()
        }
      } catch (err) {
        console.error('Tauri fullscreen error:', err)
        webToggleFullscreen()
      }
    } else {
      // Desktop: Web Fullscreen API
      webToggleFullscreen()
    }
  }

  // Helper function to seek with proper audio sync
  const seekToTime = useCallback(
    (time: number) => {
      if (disableSeeking) return
      const video = videoRef.current
      if (!video) return

      // Show seeking indicator
      setIsSeeking(true)

      // Pause playback during seek to prevent audio desync
      const wasPlaying = !video.paused
      if (wasPlaying) {
        video.pause()
      }

      // Set the new time
      video.currentTime = time

      // Wait for seeked event to ensure both audio and video are at the correct position
      const handleSeeked = () => {
        setIsSeeking(false)
        if (wasPlaying) {
          video.play().catch((e) => console.error('Failed to resume after seek:', e))
        }
        video.removeEventListener('seeked', handleSeeked)
      }

      video.addEventListener('seeked', handleSeeked)
    },
    [disableSeeking]
  )

  // Handle skip with stacking - clicking multiple times accumulates the skip amount
  const handleSkip = (direction: 'forward' | 'backward') => {
    if (disableSeeking) return
    const video = videoRef.current
    if (!video) return

    const skipSeconds = 10
    let newAmount = skipSeconds

    // If same direction, stack the skip amount
    if (skipAmount && skipAmount.direction === direction) {
      newAmount = skipAmount.amount + skipSeconds
    }

    // Actually seek (but only by 10 seconds from current position each click)
    const seekAmount =
      direction === 'forward'
        ? Math.min(duration - video.currentTime, skipSeconds)
        : Math.min(video.currentTime, skipSeconds)

    if (seekAmount > 0) {
      seekToTime(
        direction === 'forward' ? video.currentTime + seekAmount : video.currentTime - seekAmount
      )
    }

    // Update visual indicator
    setSkipAmount({ direction, amount: newAmount })

    // Clear existing timeout
    if (skipTimeoutRef.current) {
      clearTimeout(skipTimeoutRef.current)
    }

    // Hide indicator after 800ms of no clicks
    skipTimeoutRef.current = setTimeout(() => {
      setSkipAmount(null)
    }, 800)
  }

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const video = videoRef.current
      if (!video) return

      switch (e.key) {
        case ' ':
        case 'k':
          e.preventDefault()
          togglePlay()
          break
        case 'f':
          e.preventDefault()
          toggleFullscreen()
          break
        case 'm':
          e.preventDefault()
          toggleMute()
          break
        case 'ArrowLeft':
          e.preventDefault()
          handleSkip('backward')
          break
        case 'ArrowRight':
          e.preventDefault()
          handleSkip('forward')
          break
        case 'ArrowUp':
          e.preventDefault()
          {
            const newVolume = Math.min(1, video.volume + 0.1)
            video.volume = newVolume
            // Persist volume to store
            updatePlayerSettings({ volume: newVolume, muted: false })
            // Show volume indicator
            setVolumeIndicator({ level: newVolume, direction: 'up' })
            if (volumeIndicatorTimeoutRef.current) {
              clearTimeout(volumeIndicatorTimeoutRef.current)
            }
            volumeIndicatorTimeoutRef.current = setTimeout(() => {
              setVolumeIndicator(null)
            }, 800)
          }
          break
        case 'ArrowDown':
          e.preventDefault()
          {
            const newVolume = Math.max(0, video.volume - 0.1)
            video.volume = newVolume
            // Persist volume to store
            updatePlayerSettings({ volume: newVolume })
            // Show volume indicator
            setVolumeIndicator({ level: newVolume, direction: 'down' })
            if (volumeIndicatorTimeoutRef.current) {
              clearTimeout(volumeIndicatorTimeoutRef.current)
            }
            volumeIndicatorTimeoutRef.current = setTimeout(() => {
              setVolumeIndicator(null)
            }, 800)
          }
          break
        case 'n':
          e.preventDefault()
          onNextEpisode?.()
          break
        case 'p':
          e.preventDefault()
          onPreviousEpisode?.()
          break
        case 'i':
          e.preventDefault()
          handleEnterPip()
          break
        case '[':
          e.preventDefault()
          changePlaybackSpeed(
            playbackSpeedOptions[
              Math.max(0, playbackSpeedOptions.indexOf(playerSettings.playbackSpeed) - 1)
            ] ?? playbackSpeedOptions[0]
          )
          break
        case ']':
          e.preventDefault()
          changePlaybackSpeed(
            playbackSpeedOptions[
              Math.min(
                playbackSpeedOptions.length - 1,
                playbackSpeedOptions.indexOf(playerSettings.playbackSpeed) + 1
              )
            ] ?? playbackSpeedOptions[playbackSpeedOptions.length - 1]
          )
          break
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    duration,
    disableSeeking,
    onNextEpisode,
    onPreviousEpisode,
    playerSettings.playbackSpeed,
    playbackSpeedOptions,
  ])

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (disableSeeking) return
    const video = videoRef.current
    if (!video) return

    const rect = e.currentTarget.getBoundingClientRect()
    const percent = (e.clientX - rect.left) / rect.width
    const targetTime = percent * duration

    seekToTime(targetTime)
  }

  // Handle progress bar hover (time preview only)
  const handleProgressHover = (e: React.MouseEvent<HTMLDivElement>) => {
    const progressBar = progressBarRef.current
    if (!progressBar || duration === 0) return

    const rect = progressBar.getBoundingClientRect()
    const x = e.clientX - rect.left
    const percent = Math.max(0, Math.min(1, x / rect.width))
    const time = percent * duration

    setHoverPreview({
      visible: true,
      x,
      time,
    })
  }

  const handleProgressLeave = () => {
    setHoverPreview((prev) => ({ ...prev, visible: false }))
  }

  const changeQuality = (quality: string) => {
    // Convert UI label back to a structured preference.
    const next: QualityPreference =
      quality === 'Auto' || quality === 'best' || quality === 'worst'
        ? (quality as QualityPreference)
        : parseQualityPreference(quality)

    setQualityPref(next)
    updatePlayerSettings({ preferredQuality: String(next) })

    // For adaptive HLS, flip the HLS.js level in-session (no reload). For a
    // fixed-variant change the currentSource memo will re-pick and the
    // loadVideo effect will swap the URL - nothing more to do here.
    const hls = hlsRef.current
    if (hls && currentSource && isAdaptive(currentSource)) {
      if (next === 'Auto') {
        hls.currentLevel = -1
      } else if (typeof next === 'number') {
        const idx = hls.levels.findIndex((lvl) => lvl.height === next)
        if (idx !== -1) hls.currentLevel = idx
      } else if (next === 'best') {
        const maxIdx = hls.levels.reduce(
          (best, lvl, i) => (lvl.height > hls.levels[best].height ? i : best),
          0
        )
        hls.currentLevel = maxIdx
      } else if (next === 'worst') {
        const minIdx = hls.levels.reduce(
          (worst, lvl, i) => (lvl.height < hls.levels[worst].height ? i : worst),
          0
        )
        hls.currentLevel = minIdx
      }
    }

    setQualityMenuOpen(false)
  }

  const changePlaybackSpeed = (speed: number) => {
    updatePlayerSettings({ playbackSpeed: speed })
    setSpeedMenuOpen(false)
  }

  const changeAudioMode = (mode: AudioMode) => {
    setSelectedAudioMode(mode)
    setSelectedServer(0)
    setAudioMenuOpen(false)
  }

  const changeServer = (serverIndex: number) => {
    setSelectedServer(serverIndex)
    setServerMenuOpen(false)
  }

  const formatTime = (seconds: number) => {
    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)
    const s = Math.floor(seconds % 60)

    if (h > 0) {
      return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
    }
    return `${m}:${s.toString().padStart(2, '0')}`
  }

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (hideControlsTimerRef.current) {
        clearTimeout(hideControlsTimerRef.current)
      }
      if (skipTimeoutRef.current) {
        clearTimeout(skipTimeoutRef.current)
      }
      if (volumeIndicatorTimeoutRef.current) {
        clearTimeout(volumeIndicatorTimeoutRef.current)
      }
    }
  }, [])

  // Auto-hide controls with document-level mouse tracking
  // Works in both fullscreen and windowed mode for immersive viewing
  useEffect(() => {
    // Clear any existing timer when dependencies change
    if (hideControlsTimerRef.current) {
      clearTimeout(hideControlsTimerRef.current)
      hideControlsTimerRef.current = null
    }

    // In PiP mode - always show controls
    if (isPiP) {
      setShowControls(true)
      return
    }

    // Not playing - always show controls (so user can see controls when paused)
    if (!isPlaying) {
      setShowControls(true)
      return
    }

    // Playing (+ not PiP) - enable auto-hide behavior
    // Show controls initially
    setShowControls(true)

    // Start the hide timer
    const startHideTimer = () => {
      if (hideControlsTimerRef.current) {
        clearTimeout(hideControlsTimerRef.current)
      }
      hideControlsTimerRef.current = setTimeout(() => {
        setShowControls(false)
      }, 2000)
    }

    // Document-level mouse move handler
    const handleDocumentMouseMove = () => {
      setShowControls(true)
      startHideTimer()
    }

    // Add document-level listener to catch mouse movement anywhere
    document.addEventListener('mousemove', handleDocumentMouseMove)

    // On mobile: tap to toggle controls
    const handleTouchStart = () => {
      setShowControls(true)
      startHideTimer()
    }
    document.addEventListener('touchstart', handleTouchStart, { passive: true })

    // Start the initial hide timer
    startHideTimer()

    return () => {
      document.removeEventListener('mousemove', handleDocumentMouseMove)
      document.removeEventListener('touchstart', handleTouchStart)
      if (hideControlsTimerRef.current) {
        clearTimeout(hideControlsTimerRef.current)
        hideControlsTimerRef.current = null
      }
    }
  }, [isPlaying, isPiP])

  // Close pill menus when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement
      if (!target.closest('.ctrl-pill')) {
        setQualityMenuOpen(false)
        setServerMenuOpen(false)
      }
    }
    document.addEventListener('click', handleClickOutside)
    return () => document.removeEventListener('click', handleClickOutside)
  }, [])

  // Progress bar drag handling
  useEffect(() => {
    if (!isDragging || disableSeeking) return

    const handleMouseMove = (e: MouseEvent) => {
      const progressBar = progressBarRef.current
      if (!progressBar) return
      const rect = progressBar.getBoundingClientRect()
      const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
      const time = pct * duration

      // Update visual position during drag
      setCurrentTime(time)
      setHoverPreview({ visible: true, x: e.clientX - rect.left, time })
    }

    const handleMouseUp = (e: MouseEvent) => {
      setIsDragging(false)
      const progressBar = progressBarRef.current
      if (!progressBar) return
      const rect = progressBar.getBoundingClientRect()
      const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
      seekToTime(pct * duration)
      setHoverPreview((prev) => ({ ...prev, visible: false }))
    }

    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)
    return () => {
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
    }
  }, [isDragging, duration, disableSeeking, seekToTime])

  const mobile = isMobile()
  const { isLandscape } = useMobileLayout()
  const subtitleScale = Math.max(0.75, Math.min(2, (playerSettings.subtitleFontScale ?? 100) / 100))
  const subtitleFontSize = `${(mobile ? 17.6 : 23.2) * subtitleScale}px`
  const subtitleFontFamily =
    subtitleFontFamilies[playerSettings.subtitleFontFamily ?? 'system'] ??
    subtitleFontFamilies.system

  const activeSkip = useActiveSkip(mediaId, currentEpisode, duration, currentTime)

  // Phone-as-remote: report what plays and act on commands from a paired phone.
  usePresenceSender(
    useMemo(
      () =>
        buildPresence({
          title: animeTitle,
          mediaId,
          episodeId,
          episodeNumber: currentEpisode,
          episodeTitle,
          poster: posterUrl,
          position: currentTime,
          duration,
          playing: isPlaying,
          volume,
          muted: isMuted,
          skipLabel: activeSkip?.label ?? null,
          incognito,
        }),
      [animeTitle, mediaId, episodeId, currentEpisode, episodeTitle, posterUrl, currentTime, duration, isPlaying, volume, isMuted, activeSkip, incognito]
    )
  )
  const onRemote = useRef<(msg: unknown) => void>(() => {})
  useEffect(() => {
    onRemote.current = (msg) => {
      const video = videoRef.current
      if (!video) return
      const op = remoteOp(msg, {
        position: video.currentTime,
        duration: Number.isFinite(video.duration) ? video.duration : 0,
        muted: video.muted,
        skipEnd: activeSkip?.end ?? null,
      })
      switch (op?.op) {
        case 'play':
          video.play().catch(() => {})
          break
        case 'pause':
          video.pause()
          break
        case 'toggle':
          togglePlay()
          break
        case 'seek':
          seekToTime(op.to)
          break
        case 'next':
          onNextEpisode?.()
          break
        case 'prev':
          onPreviousEpisode?.()
          break
        case 'volume':
          video.volume = op.level
          video.muted = false
          updatePlayerSettings({ volume: op.level, muted: false })
          break
        case 'mute':
          video.muted = op.muted
          updatePlayerSettings({ muted: op.muted })
          break
        case 'fullscreen':
          void toggleFullscreen()
          break
      }
    }
  })
  useRemoteControl(onRemote)
  const seekPreview = useSeekPreview(
    currentSource?.preview_vtt,
    videoServer ? (u) => createProxyUrl(videoServer, u, currentSource?.referrer) : null
  )
  const hoverSprite = seekPreview && hoverPreview.visible ? seekPreview(hoverPreview.time) : null

  // Compute progress percentage
  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0

  // Season tab logic: group episodes into seasons of 26
  const seasonCount = episodes ? Math.ceil(episodes.length / 26) : 0
  const [activeSeason, setActiveSeason] = useState(0)
  const seasonEpisodes = useMemo(() => {
    if (!episodes || seasonCount <= 1) return episodes || []
    const start = activeSeason * 26
    return episodes.slice(start, start + 26)
  }, [episodes, activeSeason, seasonCount])

  // Auto-set active season based on current episode
  useEffect(() => {
    if (!episodes || seasonCount <= 1 || typeof currentEpisode !== 'number') return
    const epIndex = episodes.findIndex((ep) => ep.number === currentEpisode)
    if (epIndex >= 0) {
      const season = Math.floor(epIndex / 26)
      setActiveSeason(season)
    }
  }, [currentEpisode, episodes, seasonCount])

  // ─── JSX ───────────────────────────────────────────────────────────────────────

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full flex overflow-hidden"
      style={{
        // Mobile (Android/iOS): CSS fullscreen since we bypass the browser Fullscreen API
        // Native bridge hides system bars, but we still need to fill the viewport
        ...((isAndroid() || isIOS()) && isFullscreen
          ? {
              position: 'fixed' as const,
              inset: 0,
              zIndex: 9999,
              width: '100vw',
              height: '100vh',
            }
          : {}),
      }}
    >
      {/* ── Video Area ────────────────────────────────────────────── */}
      <div
        className="flex-1 relative bg-black overflow-hidden"
        style={{ cursor: !showControls && !isPiP ? 'none' : 'default' }}
        onClick={togglePlay}
        onMouseMove={() => {
          /* handled by document-level listener */
        }}
      >
        {/* Video Element */}
        <video
          ref={videoRef}
          className="absolute inset-0 w-full h-full"
          preload="auto"
          playsInline
          poster={posterUrl}
          style={{
            objectFit: videoFitMode,
            willChange: 'transform',
            contain: 'layout style paint',
            transform: 'translateZ(0)',
          }}
        />

        {/* ── Overlay Gradients ─────────────────────────────────── */}
        <div
          className="absolute top-0 left-0 right-0 h-[120px] z-[8] pointer-events-none transition-opacity duration-[400ms]"
          style={{
            background:
              'linear-gradient(to bottom, rgba(0,0,0,0.75) 0%, rgba(0,0,0,0.3) 60%, transparent 100%)',
            opacity: showControls || !isPlaying ? 1 : 0,
          }}
        />
        <div
          className="absolute bottom-0 left-0 right-0 h-[200px] z-[8] pointer-events-none transition-opacity duration-[400ms]"
          style={{
            background:
              'linear-gradient(to top, rgba(0,0,0,0.88) 0%, rgba(0,0,0,0.5) 50%, transparent 100%)',
            opacity: showControls || !isPlaying ? 1 : 0,
          }}
        />

        {activeSubtitleText && (
          <div
            className="absolute left-6 right-6 z-[11] pointer-events-none flex justify-center"
            style={{ bottom: showControls || !isPlaying ? '104px' : '42px' }}
          >
            <div
              className="max-w-[86%] whitespace-pre-line text-center font-semibold leading-tight text-white"
              style={{
                fontSize: subtitleFontSize,
                fontFamily: subtitleFontFamily,
                textShadow: '0 2px 4px #000, 0 0 8px #000',
                background: 'rgba(0, 0, 0, 0.38)',
                borderRadius: 6,
                padding: '4px 10px',
              }}
            >
              {activeSubtitleText}
            </div>
          </div>
        )}

        {mobile && (
          <MobilePlayerControls
            videoRef={videoRef}
            title={animeTitle}
            episodeLabel={`EP ${currentEpisode ?? ''}${episodeTitle ? ` · ${episodeTitle}` : ''}${currentSource?.server === 'Local' ? ' · Downloaded' : ''}`}
            isPlaying={isPlaying}
            currentTime={currentTime}
            duration={duration}
            bufferedPercentage={bufferedPercentage}
            landscape={isLandscape || isFullscreen}
            isFullscreen={isFullscreen}
            disableSeeking={disableSeeking}
            suspended={!!error || showNextEpisodeOverlay}
            togglePlay={togglePlay}
            seekTo={seekToTime}
            skipBy={handleSkip}
            toggleFullscreen={toggleFullscreen}
            onBack={onGoBack}
            onMinimize={handleEnterPip}
            qualities={availableQualities}
            selectedQuality={selectedQuality}
            onQuality={changeQuality}
            servers={servers}
            selectedServer={selectedServer}
            onServer={changeServer}
            audioModes={audioModes}
            audioMode={selectedAudioMode}
            onAudio={changeAudioMode}
            subtitleTracks={subtitleTracks.map((s) => ({
              url: s.url,
              label: s.label || s.language,
            }))}
            selectedSubtitleUrl={selectedSubtitleUrl}
            onSubtitle={setSelectedSubtitleUrl}
            subtitleFontScale={playerSettings.subtitleFontScale ?? 100}
            subtitleFontFamily={playerSettings.subtitleFontFamily ?? 'system'}
            onSubtitleStyle={updatePlayerSettings}
            speeds={playbackSpeedOptions}
            speed={playerSettings.playbackSpeed}
            onSpeed={(s) => updatePlayerSettings({ playbackSpeed: s })}
            hasNext={hasNextEpisode}
            onNext={() => onNextEpisode?.()}
            episodes={episodes}
            currentEpisode={currentEpisode}
            onEpisodeSelect={onEpisodeSelect}
            skipLabel={activeSkip?.label ?? null}
            onSkip={() => activeSkip && seekToTime(activeSkip.end)}
            seekPreview={seekPreview}
            resumedAt={initialTime}
            offline={currentSource?.server === 'Local'}
          />
        )}

        {!mobile && (
          <>
            {/* ── Center Play Button ────────────────────────────────── */}
            <div
              className={`absolute top-1/2 left-1/2 z-[5] flex items-center justify-center w-[72px] h-[72px] rounded-full cursor-pointer transition-all duration-200 ${
                isPlaying ? 'opacity-0 pointer-events-none scale-[0.8]' : 'opacity-100 scale-100'
              }`}
              style={{
                transform: `translate(-50%, -50%)${isPlaying ? ' scale(0.8)' : ''}`,
                background: 'var(--color-cobalt)',
                boxShadow: 'none',
              }}
              onClick={(e) => {
                e.stopPropagation()
                togglePlay()
              }}
            >
              <svg
                width="30"
                height="30"
                viewBox="0 0 24 24"
                fill="white"
                stroke="none"
                className="ml-[3px]"
              >
                <polygon points="6,3 20,12 6,21" />
              </svg>
            </div>

            {/* ── Skip Intro Button ─────────────────────────────────── */}
            {!disableSeeking && activeSkip && (
              <div
                className={`absolute bottom-[100px] right-6 z-10 flex items-center gap-2 py-[10px] px-5 rounded cursor-pointer transition-all duration-150 ${
                  showControls || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
                }`}
                style={{
                  background: 'rgba(255, 255, 255, 0.08)',
                  border: '1px solid rgba(255, 255, 255, 0.25)',
                  backdropFilter: 'none',
                  WebkitBackdropFilter: 'none',
                  fontFamily: 'var(--font-sans)',
                  fontSize: '0.875rem',
                  fontWeight: 600,
                  letterSpacing: '0.02em',
                  color: 'var(--color-ink)',
                }}
                onClick={(e) => {
                  e.stopPropagation()
                  seekToTime(activeSkip.end)
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = 'rgba(255, 255, 255, 0.18)'
                  e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.4)'
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'rgba(255, 255, 255, 0.08)'
                  e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.25)'
                }}
              >
                {activeSkip.label}
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points="13 17 18 12 13 7" />
                  <polyline points="6 17 11 12 6 7" />
                </svg>
              </div>
            )}

            {/* ── Top Bar ───────────────────────────────────────────── */}
            <div
              className={`absolute top-0 left-0 right-0 z-10 flex items-center gap-4 transition-opacity duration-[400ms] ${
                mobile ? 'p-3 px-[max(12px,env(safe-area-inset-left))]' : 'py-[18px] px-6'
              } ${showControls || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
              onClick={(e) => e.stopPropagation()}
            >
              {onGoBack && (
                <button
                  onClick={onGoBack}
                  className="flex-shrink-0 flex items-center justify-center w-[38px] h-[38px] rounded-full transition-all duration-150"
                  style={{
                    background: 'rgba(255, 255, 255, 0.1)',
                    backdropFilter: 'none',
                    WebkitBackdropFilter: 'none',
                    border: '1px solid var(--color-rule)',
                    color: 'var(--color-ink)',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = 'rgba(255, 255, 255, 0.18)'
                    e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.2)'
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'rgba(255, 255, 255, 0.1)'
                    e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.12)'
                  }}
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M19 12H5" />
                    <polyline points="12 19 5 12 12 5" />
                  </svg>
                </button>
              )}
              <div className="flex flex-col gap-[2px] min-w-0">
                {animeTitle && (
                  <div className="font-display font-bold text-[0.9375rem] text-white/95 truncate">
                    {animeTitle}
                  </div>
                )}
                {currentEpisode && (
                  <div className="text-xs text-white/50" style={{ fontFamily: 'var(--font-sans)' }}>
                    E{currentEpisode}
                    {episodeTitle && !episodeTitle.toLowerCase().startsWith('episode')
                      ? ` \u00B7 ${episodeTitle}`
                      : ''}
                  </div>
                )}
              </div>
              {/* Rightmost; hides with the chrome during playback (user call), shows when paused or moved. */}
              <IncognitoSwitch overlay compact={mobile} className="ml-auto" />
            </div>

            {/* ── Bottom Controls ───────────────────────────────────── */}
            <div
              className={`absolute bottom-0 left-0 right-0 z-10 transition-opacity duration-[400ms] ${
                mobile
                  ? 'px-[max(12px,env(safe-area-inset-left))] pb-[max(8px,env(safe-area-inset-bottom))]'
                  : 'px-6 pb-[18px]'
              } ${showControls || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
              onClick={(e) => e.stopPropagation()}
            >
              {/* ── Progress Bar ──────────────────────────────────── */}
              <div
                ref={progressBarRef}
                className={`relative mb-[14px] group/progress select-none ${disableSeeking ? 'cursor-default' : 'cursor-pointer'}`}
                style={{ height: '3px', padding: '8px 0', boxSizing: 'content-box' }}
                onMouseDown={(e) => {
                  e.preventDefault()
                  if (disableSeeking) return
                  setIsDragging(true)
                  // Seek to clicked position immediately
                  const rect = e.currentTarget.getBoundingClientRect()
                  const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
                  setCurrentTime(pct * duration)
                }}
                onMouseMove={handleProgressHover}
                onMouseLeave={handleProgressLeave}
                onClick={(e) => {
                  e.stopPropagation()
                  if (!disableSeeking && !isDragging) handleSeek(e)
                }}
              >
                {/* Background track */}
                <div
                  className="absolute left-0 right-0 top-[8px] h-[3px] group-hover/progress:h-[5px] rounded-sm transition-[height] duration-[120ms]"
                  style={{ background: 'rgba(255, 255, 255, 0.2)' }}
                />
                {/* Buffered */}
                <div
                  className="absolute left-0 top-[8px] h-[3px] group-hover/progress:h-[5px] rounded-sm transition-[height] duration-[120ms] pointer-events-none"
                  style={{
                    width: `${bufferedPercentage}%`,
                    background: 'rgba(255, 255, 255, 0.25)',
                  }}
                />
                {/* Played */}
                <div
                  className="absolute left-0 top-[8px] h-[3px] group-hover/progress:h-[5px] rounded-sm transition-[height] duration-[120ms] pointer-events-none"
                  style={{ width: `${progressPercent}%`, background: 'var(--color-cobalt)' }}
                />
                {/* Thumb */}
                <div
                  className={`absolute top-1/2 pointer-events-none transition-transform duration-[120ms] ${isDragging ? '' : 'scale-0 group-hover/progress:scale-100'}`}
                  style={{
                    left: `${progressPercent}%`,
                    transform: `translate(-50%, -50%)${isDragging ? ' scale(1)' : ''}`,
                    width: '14px',
                    height: '14px',
                    borderRadius: '50%',
                    background: 'var(--color-cobalt)',
                    boxShadow: 'none',
                    cursor: isDragging ? 'grabbing' : 'grab',
                  }}
                />
                {hoverSprite && (
                  <div
                    className="absolute pointer-events-none rounded overflow-hidden border border-white/20"
                    style={{
                      top: `${-28 - 6 - (hoverSprite.h * 160) / hoverSprite.w}px`,
                      left: `${Math.max(80, Math.min(hoverPreview.x, (progressBarRef.current?.clientWidth || 0) - 80))}px`,
                      transform: 'translateX(-50%)',
                      width: 160,
                      height: (hoverSprite.h * 160) / hoverSprite.w,
                    }}
                  >
                    <div
                      style={{
                        width: hoverSprite.w,
                        height: hoverSprite.h,
                        backgroundImage: `url("${hoverSprite.url}")`,
                        backgroundPosition: `-${hoverSprite.x}px -${hoverSprite.y}px`,
                        transform: `scale(${160 / hoverSprite.w})`,
                        transformOrigin: 'top left',
                      }}
                    />
                  </div>
                )}
                {/* Tooltip */}
                {hoverPreview.visible && (
                  <div
                    className="absolute pointer-events-none transition-opacity duration-[120ms]"
                    style={{
                      top: '-28px',
                      left: `${Math.max(20, Math.min(hoverPreview.x, (progressBarRef.current?.clientWidth || 0) - 20))}px`,
                      transform: 'translateX(-50%)',
                      padding: '3px 8px',
                      borderRadius: '4px',
                      background: 'var(--color-sheet)',
                      color: 'var(--color-ink)',
                      fontFamily: 'var(--font-mono)',
                      fontSize: '0.7rem',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {formatTime(hoverPreview.time)}
                  </div>
                )}
              </div>

              {/* ── Controls Row ──────────────────────────────────── */}
              <div className="flex items-center justify-between">
                {/* Left group */}
                <div className="flex items-center gap-[6px]">
                  {/* Play/Pause */}
                  <button
                    className="flex items-center justify-center w-[42px] h-[42px] rounded-full text-white/85 hover:text-white hover:bg-white/[0.08] transition-all duration-[120ms]"
                    onClick={togglePlay}
                    title="Play/Pause (K)"
                  >
                    {isPlaying ? (
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="white" stroke="none">
                        <rect x="5" y="3" width="4" height="18" rx="1" />
                        <rect x="15" y="3" width="4" height="18" rx="1" />
                      </svg>
                    ) : (
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="white" stroke="none">
                        <polygon points="6,3 20,12 6,21" />
                      </svg>
                    )}
                  </button>

                  {/* Rewind 10s */}
                  <button
                    className="flex items-center justify-center w-9 h-9 rounded-full text-white/85 hover:text-white hover:bg-white/[0.08] transition-all duration-[120ms]"
                    onClick={() => handleSkip('backward')}
                    disabled={disableSeeking}
                    title="Rewind 10s"
                  >
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M11 19a8 8 0 1 0 0-14.4" />
                      <polyline points="11 4 4 4 4 11" />
                      <text
                        x="11.5"
                        y="15.5"
                        fill="currentColor"
                        stroke="none"
                        fontSize="7"
                        fontFamily="sans-serif"
                        fontWeight="700"
                        textAnchor="middle"
                      >
                        10
                      </text>
                    </svg>
                  </button>

                  {/* Forward 10s */}
                  <button
                    className="flex items-center justify-center w-9 h-9 rounded-full text-white/85 hover:text-white hover:bg-white/[0.08] transition-all duration-[120ms]"
                    onClick={() => handleSkip('forward')}
                    disabled={disableSeeking}
                    title="Forward 10s"
                  >
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M13 5a8 8 0 1 1 0 14.4" />
                      <polyline points="13 4 20 4 20 11" />
                      <text
                        x="12.5"
                        y="15.5"
                        fill="currentColor"
                        stroke="none"
                        fontSize="7"
                        fontFamily="sans-serif"
                        fontWeight="700"
                        textAnchor="middle"
                      >
                        10
                      </text>
                    </svg>
                  </button>

                  {/* Volume group (desktop only) */}
                  {!mobile && (
                    <div className="flex items-center gap-[2px] group/volume">
                      <button
                        className="flex items-center justify-center w-9 h-9 rounded-full text-white/85 hover:text-white hover:bg-white/[0.08] transition-all duration-[120ms]"
                        onClick={toggleMute}
                        title="Mute (M)"
                      >
                        {isMuted || volume === 0 ? (
                          <svg
                            width="18"
                            height="18"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                            <line x1="23" y1="9" x2="17" y2="15" />
                            <line x1="17" y1="9" x2="23" y2="15" />
                          </svg>
                        ) : (
                          <svg
                            width="18"
                            height="18"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                            <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                            <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                          </svg>
                        )}
                      </button>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        value={isMuted ? 0 : Math.round(volume * 100)}
                        onChange={(e) => {
                          const v = parseInt(e.target.value) / 100
                          const video = videoRef.current
                          if (video) {
                            video.volume = v
                            if (v > 0) video.muted = false
                            updatePlayerSettings({ volume: v, muted: v === 0 })
                          }
                        }}
                        className="w-0 opacity-0 group-hover/volume:w-[72px] group-hover/volume:opacity-100 transition-all duration-200 h-1 cursor-pointer"
                        style={{ accentColor: 'var(--color-cobalt)' }}
                      />
                    </div>
                  )}

                  {/* Separator */}
                  <div
                    className="w-px h-[18px] mx-1 flex-shrink-0"
                    style={{ background: 'rgba(255, 255, 255, 0.12)' }}
                  />

                  {/* Time display */}
                  <span
                    className="whitespace-nowrap ml-1"
                    style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: '0.75rem',
                      color: 'var(--color-ink-2)',
                    }}
                  >
                    {formatTime(currentTime)} <span style={{ opacity: 0.4 }}>/</span>{' '}
                    {formatTime(duration)}
                  </span>
                </div>

                {/* Right group */}
                <div className="flex items-center gap-[6px]">
                  {/* Quality pill */}
                  <div className="ctrl-pill relative">
                    <button
                      className="flex items-center gap-1 py-1 px-3 rounded transition-all duration-[120ms] whitespace-nowrap"
                      style={{
                        background: 'rgba(255, 255, 255, 0.08)',
                        border: '1px solid var(--color-rule)',
                        color: 'var(--color-ink)',
                        fontFamily: 'var(--font-mono)',
                        fontSize: '0.7rem',
                        fontWeight: 600,
                      }}
                      onClick={() => {
                        setQualityMenuOpen(!qualityMenuOpen)
                        setAudioMenuOpen(false)
                        setSubtitleMenuOpen(false)
                        setServerMenuOpen(false)
                        setSpeedMenuOpen(false)
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.background = 'rgba(255, 255, 255, 0.14)'
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = 'rgba(255, 255, 255, 0.08)'
                      }}
                    >
                      {selectedQuality}
                      <svg
                        width="10"
                        height="10"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <polyline points="6 9 12 15 18 9" />
                      </svg>
                    </button>
                    {qualityMenuOpen && (
                      <div
                        className="absolute bottom-[calc(100%+8px)] right-0 min-w-[120px] rounded-lg overflow-hidden z-50"
                        style={{
                          background: 'var(--color-sheet)',
                          backdropFilter: 'none',
                          WebkitBackdropFilter: 'none',
                          border: '1px solid var(--color-rule)',
                          boxShadow: 'var(--shadow-lg)',
                        }}
                      >
                        {availableQualities.map((quality) => (
                          <button
                            key={quality}
                            className="w-full text-left flex items-center justify-between transition-all duration-[120ms] hover:bg-white/[0.08]"
                            style={{
                              padding: '9px 14px',
                              fontFamily: 'var(--font-sans)',
                              fontSize: '0.8125rem',
                              color:
                                selectedQuality === quality
                                  ? 'var(--color-cobalt)'
                                  : 'var(--color-ink-2)',
                              cursor: 'pointer',
                            }}
                            onClick={() => changeQuality(quality)}
                            onMouseEnter={(e) => {
                              if (selectedQuality !== quality)
                                e.currentTarget.style.color = 'var(--color-ink)'
                            }}
                            onMouseLeave={(e) => {
                              if (selectedQuality !== quality)
                                e.currentTarget.style.color = 'var(--color-ink-2)'
                            }}
                          >
                            {quality}
                            {selectedQuality === quality && (
                              <span
                                className="w-[6px] h-[6px] rounded-full"
                                style={{
                                  background: 'var(--color-cobalt)',
                                  boxShadow: 'none',
                                }}
                              />
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Speed pill */}
                  <div className="ctrl-pill relative">
                    <button
                      className="flex items-center gap-1 py-1 px-3 rounded transition-all duration-[120ms] whitespace-nowrap"
                      style={{
                        background: 'rgba(255, 255, 255, 0.08)',
                        border: '1px solid var(--color-rule)',
                        color: 'var(--color-ink)',
                        fontFamily: 'var(--font-mono)',
                        fontSize: '0.7rem',
                        fontWeight: 600,
                      }}
                      onClick={() => {
                        setSpeedMenuOpen(!speedMenuOpen)
                        setQualityMenuOpen(false)
                        setAudioMenuOpen(false)
                        setSubtitleMenuOpen(false)
                        setServerMenuOpen(false)
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.background = 'rgba(255, 255, 255, 0.14)'
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = 'rgba(255, 255, 255, 0.08)'
                      }}
                      title="Playback Speed ([ / ])"
                    >
                      {selectedPlaybackSpeedLabel}
                      <svg
                        width="10"
                        height="10"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <polyline points="6 9 12 15 18 9" />
                      </svg>
                    </button>
                    {speedMenuOpen && (
                      <div
                        className="absolute bottom-[calc(100%+8px)] right-0 min-w-[120px] rounded-lg overflow-hidden z-50"
                        style={{
                          background: 'var(--color-sheet)',
                          backdropFilter: 'none',
                          WebkitBackdropFilter: 'none',
                          border: '1px solid var(--color-rule)',
                          boxShadow: 'var(--shadow-lg)',
                        }}
                      >
                        {playbackSpeedOptions.map((speed) => {
                          const speedLabel = `${speed.toFixed(speed % 1 === 0 ? 1 : 2)}x`

                          return (
                            <button
                              key={speed}
                              className="w-full text-left flex items-center justify-between transition-all duration-[120ms] hover:bg-white/[0.08]"
                              style={{
                                padding: '9px 14px',
                                fontFamily: 'var(--font-sans)',
                                fontSize: '0.8125rem',
                                color:
                                  playerSettings.playbackSpeed === speed
                                    ? 'var(--color-cobalt)'
                                    : 'var(--color-ink-2)',
                                cursor: 'pointer',
                              }}
                              onClick={() => changePlaybackSpeed(speed)}
                              onMouseEnter={(e) => {
                                if (playerSettings.playbackSpeed !== speed)
                                  e.currentTarget.style.color = 'var(--color-ink)'
                              }}
                              onMouseLeave={(e) => {
                                if (playerSettings.playbackSpeed !== speed) {
                                  e.currentTarget.style.color = 'var(--color-ink-2)'
                                }
                              }}
                            >
                              {speedLabel}
                              {playerSettings.playbackSpeed === speed && (
                                <span
                                  className="w-[6px] h-[6px] rounded-full"
                                  style={{
                                    background: 'var(--color-cobalt)',
                                    boxShadow: 'none',
                                  }}
                                />
                              )}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>

                  {/* Subtitle pill */}
                  {subtitleTracks.length > 0 && (
                    <div className="ctrl-pill relative">
                      <button
                        className="flex items-center gap-1 py-1 px-3 rounded transition-all duration-[120ms] whitespace-nowrap"
                        style={{
                          background: 'rgba(255, 255, 255, 0.08)',
                          border: '1px solid var(--color-rule)',
                          color: 'var(--color-ink)',
                          fontFamily: 'var(--font-mono)',
                          fontSize: '0.7rem',
                          fontWeight: 600,
                        }}
                        onClick={() => {
                          setSubtitleMenuOpen(!subtitleMenuOpen)
                          setQualityMenuOpen(false)
                          setAudioMenuOpen(false)
                          setServerMenuOpen(false)
                          setSpeedMenuOpen(false)
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.background = 'rgba(255, 255, 255, 0.14)'
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = 'rgba(255, 255, 255, 0.08)'
                        }}
                      >
                        {selectedSubtitleLabel}
                        <svg
                          width="10"
                          height="10"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <polyline points="6 9 12 15 18 9" />
                        </svg>
                      </button>
                      {subtitleMenuOpen && (
                        <div
                          className="absolute bottom-[calc(100%+8px)] right-0 min-w-[150px] max-w-[240px] rounded-lg overflow-hidden z-50"
                          style={{
                            background: 'var(--color-sheet)',
                            backdropFilter: 'none',
                            WebkitBackdropFilter: 'none',
                            border: '1px solid var(--color-rule)',
                            boxShadow: 'var(--shadow-lg)',
                            maxHeight: 'min(360px, calc(100vh - 180px))',
                            overflowY: 'auto',
                          }}
                        >
                          {[{ url: 'off', label: 'Off', language: 'off' }, ...subtitleTracks].map(
                            (track) => {
                              const selected = selectedSubtitleUrl === track.url
                              const label =
                                track.url === 'off'
                                  ? 'Off'
                                  : track.label || track.language || 'Subtitles'
                              return (
                                <button
                                  key={track.url}
                                  className="w-full text-left flex items-center justify-between gap-3 transition-all duration-[120ms] hover:bg-white/[0.08]"
                                  style={{
                                    padding: '9px 14px',
                                    fontFamily: 'var(--font-sans)',
                                    fontSize: '0.8125rem',
                                    color: selected ? 'var(--color-cobalt)' : 'var(--color-ink-2)',
                                    cursor: 'pointer',
                                  }}
                                  onClick={() => {
                                    setSelectedSubtitleUrl(track.url)
                                    setSubtitleMenuOpen(false)
                                  }}
                                  onMouseEnter={(e) => {
                                    if (!selected) e.currentTarget.style.color = 'var(--color-ink)'
                                  }}
                                  onMouseLeave={(e) => {
                                    if (!selected) {
                                      e.currentTarget.style.color = 'var(--color-ink-2)'
                                    }
                                  }}
                                >
                                  <span className="min-w-0 truncate">{label}</span>
                                  {selected && (
                                    <span
                                      className="w-[6px] h-[6px] rounded-full flex-shrink-0"
                                      style={{
                                        background: 'var(--color-cobalt)',
                                        boxShadow: 'none',
                                      }}
                                    />
                                  )}
                                </button>
                              )
                            }
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Audio pill */}
                  {audioModes.length > 1 && (
                    <div className="ctrl-pill relative">
                      <button
                        className="flex items-center gap-1 py-1 px-3 rounded transition-all duration-[120ms] whitespace-nowrap"
                        style={{
                          background: 'rgba(255, 255, 255, 0.08)',
                          border: '1px solid var(--color-rule)',
                          color: 'var(--color-ink)',
                          fontFamily: 'var(--font-mono)',
                          fontSize: '0.7rem',
                          fontWeight: 600,
                        }}
                        onClick={() => {
                          setAudioMenuOpen(!audioMenuOpen)
                          setQualityMenuOpen(false)
                          setSubtitleMenuOpen(false)
                          setServerMenuOpen(false)
                          setSpeedMenuOpen(false)
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.background = 'rgba(255, 255, 255, 0.14)'
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = 'rgba(255, 255, 255, 0.08)'
                        }}
                      >
                        {audioModeLabel(selectedAudioMode)}
                        <svg
                          width="10"
                          height="10"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <polyline points="6 9 12 15 18 9" />
                        </svg>
                      </button>
                      {audioMenuOpen && (
                        <div
                          className="absolute bottom-[calc(100%+8px)] right-0 min-w-[96px] rounded-lg overflow-hidden z-50"
                          style={{
                            background: 'var(--color-sheet)',
                            backdropFilter: 'none',
                            WebkitBackdropFilter: 'none',
                            border: '1px solid var(--color-rule)',
                            boxShadow: 'var(--shadow-lg)',
                          }}
                        >
                          {audioModes.map((mode) => (
                            <button
                              key={mode}
                              className="w-full text-left flex items-center justify-between transition-all duration-[120ms] hover:bg-white/[0.08]"
                              style={{
                                padding: '9px 14px',
                                fontFamily: 'var(--font-sans)',
                                fontSize: '0.8125rem',
                                color:
                                  selectedAudioMode === mode
                                    ? 'var(--color-cobalt)'
                                    : 'var(--color-ink-2)',
                                cursor: 'pointer',
                              }}
                              onClick={() => changeAudioMode(mode)}
                              onMouseEnter={(e) => {
                                if (selectedAudioMode !== mode)
                                  e.currentTarget.style.color = 'var(--color-ink)'
                              }}
                              onMouseLeave={(e) => {
                                if (selectedAudioMode !== mode) {
                                  e.currentTarget.style.color = 'var(--color-ink-2)'
                                }
                              }}
                            >
                              {audioModeLabel(mode)}
                              {selectedAudioMode === mode && (
                                <span
                                  className="w-[6px] h-[6px] rounded-full"
                                  style={{
                                    background: 'var(--color-cobalt)',
                                    boxShadow: 'none',
                                  }}
                                />
                              )}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Server pill */}
                  {servers.length > 1 && (
                    <div className="ctrl-pill relative">
                      <button
                        className="flex items-center gap-1 py-1 px-3 rounded transition-all duration-[120ms] whitespace-nowrap"
                        style={{
                          background: 'rgba(255, 255, 255, 0.08)',
                          border: '1px solid var(--color-rule)',
                          color: 'var(--color-ink)',
                          fontFamily: 'var(--font-mono)',
                          fontSize: '0.7rem',
                          fontWeight: 600,
                        }}
                        onClick={() => {
                          setServerMenuOpen(!serverMenuOpen)
                          setQualityMenuOpen(false)
                          setAudioMenuOpen(false)
                          setSubtitleMenuOpen(false)
                          setSpeedMenuOpen(false)
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.background = 'rgba(255, 255, 255, 0.14)'
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = 'rgba(255, 255, 255, 0.08)'
                        }}
                      >
                        {servers[selectedServer]}
                        <svg
                          width="10"
                          height="10"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <polyline points="6 9 12 15 18 9" />
                        </svg>
                      </button>
                      {serverMenuOpen && (
                        <div
                          className="absolute bottom-[calc(100%+8px)] right-0 min-w-[120px] rounded-lg overflow-hidden z-50"
                          style={{
                            background: 'var(--color-sheet)',
                            backdropFilter: 'none',
                            WebkitBackdropFilter: 'none',
                            border: '1px solid var(--color-rule)',
                            boxShadow: 'var(--shadow-lg)',
                          }}
                        >
                          {servers.map((server, index) => (
                            <button
                              key={server}
                              className="w-full text-left flex items-center justify-between transition-all duration-[120ms] hover:bg-white/[0.08]"
                              style={{
                                padding: '9px 14px',
                                fontFamily: 'var(--font-sans)',
                                fontSize: '0.8125rem',
                                color:
                                  selectedServer === index
                                    ? 'var(--color-cobalt)'
                                    : 'var(--color-ink-2)',
                                cursor: 'pointer',
                              }}
                              onClick={() => changeServer(index)}
                              onMouseEnter={(e) => {
                                if (selectedServer !== index)
                                  e.currentTarget.style.color = 'var(--color-ink)'
                              }}
                              onMouseLeave={(e) => {
                                if (selectedServer !== index)
                                  e.currentTarget.style.color = 'var(--color-ink-2)'
                              }}
                            >
                              {server}
                              {selectedServer === index && (
                                <span
                                  className="w-[6px] h-[6px] rounded-full"
                                  style={{
                                    background: 'var(--color-cobalt)',
                                    boxShadow: 'none',
                                  }}
                                />
                              )}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Separator */}
                  <div
                    className="w-px h-[18px] mx-1 flex-shrink-0"
                    style={{ background: 'rgba(255, 255, 255, 0.12)' }}
                  />

                  {/* Video Fit Mode */}
                  <button
                    className="flex items-center justify-center h-9 px-2 rounded-full text-white/85 hover:text-white hover:bg-white/[0.08] transition-all duration-[120ms] font-bold tracking-wide text-[10px]"
                    onClick={cycleVideoFit}
                    title={`Video fit: ${fitModeLabel}`}
                  >
                    {fitModeLabel}
                  </button>

                  {/* Download */}
                  {animeTitle && currentEpisode && mediaId && episodeId && (
                    <DownloadButton
                      sources={sources}
                      mediaId={mediaId}
                      episodeId={episodeId}
                      animeTitle={animeTitle}
                      episodeNumber={currentEpisode}
                      subtitles={subtitles}
                    />
                  )}

                  {/* Picture-in-Picture */}
                  {mediaId && episodeId && (
                    <button
                      className="flex items-center justify-center w-9 h-9 rounded-full text-white/85 hover:text-white hover:bg-white/[0.08] transition-all duration-[120ms]"
                      onClick={handleEnterPip}
                      title="Mini Player"
                    >
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <rect x="2" y="3" width="20" height="14" rx="2" />
                        <rect
                          x="12"
                          y="10"
                          width="9"
                          height="6"
                          rx="1"
                          fill="currentColor"
                          fillOpacity="0.4"
                          stroke="none"
                        />
                      </svg>
                    </button>
                  )}

                  {/* Next episode */}
                  {hasNextEpisode && (
                    <button
                      className="flex items-center justify-center w-9 h-9 rounded-full text-white/85 hover:text-white hover:bg-white/[0.08] transition-all duration-[120ms]"
                      onClick={() => onNextEpisode?.()}
                      title="Next Episode (N)"
                    >
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <polygon points="5 4 15 12 5 20 5 4" fill="currentColor" opacity="0.85" />
                        <line x1="19" y1="5" x2="19" y2="19" />
                      </svg>
                    </button>
                  )}

                  {/* Fullscreen */}
                  <button
                    className="flex items-center justify-center w-9 h-9 rounded-full text-white/85 hover:text-white hover:bg-white/[0.08] transition-all duration-[120ms]"
                    onClick={toggleFullscreen}
                    title="Fullscreen (F)"
                  >
                    {isFullscreen ? (
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />
                      </svg>
                    ) : (
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
                      </svg>
                    )}
                  </button>

                  {/* Separator */}
                  {!mobile && episodes && episodes.length > 0 && (
                    <div
                      className="w-px h-[18px] mx-1 flex-shrink-0"
                      style={{ background: 'rgba(255, 255, 255, 0.12)' }}
                    />
                  )}

                  {/* Sidebar toggle (desktop only) */}
                  {!mobile && episodes && episodes.length > 0 && (
                    <button
                      className="flex items-center justify-center w-9 h-9 rounded-full text-white/85 hover:text-white hover:bg-white/[0.08] transition-all duration-[120ms]"
                      onClick={() => setShowSidebar(!showSidebar)}
                      title="Episodes"
                    >
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <rect x="2" y="3" width="20" height="18" rx="2" />
                        <line x1="9" y1="3" x2="9" y2="21" />
                      </svg>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </>
        )}

        {/* ── Keyboard Shortcuts Hint ───────────────────────────── */}
        {showShortcutsHint && !mobile && (
          <div
            className="absolute bottom-[18px] left-1/2 z-10 flex items-center gap-4 py-[6px] px-4 rounded-full pointer-events-none transition-opacity duration-300"
            style={{
              transform: 'translateX(-50%)',
              background: 'rgba(0, 0, 0, 0.7)',
              backdropFilter: 'none',
              WebkitBackdropFilter: 'none',
              border: '1px solid var(--color-rule)',
            }}
          >
            {[
              { key: 'K', label: 'Play' },
              { key: 'F', label: 'Fullscreen' },
              { key: 'M', label: 'Mute' },
              { keys: ['\u2190', '\u2192'], label: 'Seek' },
              { keys: ['[', ']'], label: 'Speed' },
              { key: 'N', label: 'Next' },
              { key: 'I', label: 'Mini' },
            ].map((item, i) => (
              <div
                key={i}
                className="flex items-center gap-[5px] text-[0.65rem] text-white/35 whitespace-nowrap"
              >
                {'keys' in item ? (
                  item.keys!.map((k, j) => (
                    <span
                      key={j}
                      className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-[3px] text-[0.6rem] text-white/50"
                      style={{
                        background: 'rgba(255,255,255,0.08)',
                        border: '1px solid var(--color-rule)',
                        fontFamily: 'var(--font-mono)',
                      }}
                    >
                      {k}
                    </span>
                  ))
                ) : (
                  <span
                    className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-[3px] text-[0.6rem] text-white/50"
                    style={{
                      background: 'rgba(255,255,255,0.08)',
                      border: '1px solid var(--color-rule)',
                      fontFamily: 'var(--font-mono)',
                    }}
                  >
                    {item.key}
                  </span>
                )}
                <span>{item.label}</span>
              </div>
            ))}
          </div>
        )}

        {/* ── Skip Amount Indicator ─────────────────────────────── */}
        {skipAmount && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-20">
            <div
              className={`flex flex-col items-center ${skipAmount.direction === 'forward' ? 'translate-x-24' : '-translate-x-24'}`}
            >
              <div className="bg-black/60 rounded-full p-6">
                <svg className="w-8 h-8" viewBox="0 0 24 24" fill="currentColor">
                  {skipAmount.direction === 'backward' ? (
                    <path d="M11 18V6l-8.5 6 8.5 6zm.5-6l8.5 6V6l-8.5 6z" />
                  ) : (
                    <path d="M4 18l8.5-6L4 6v12zm9-12v12l8.5-6L13 6z" />
                  )}
                </svg>
              </div>
              <span className="mt-2 text-lg font-bold text-white">{skipAmount.amount}s</span>
            </div>
          </div>
        )}

        {/* ── Volume Indicator Overlay ──────────────────────────── */}
        {volumeIndicator && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-20">
            <div className="flex flex-col items-center">
              <div className="bg-black/60 rounded-full p-6">
                <div className="flex items-center gap-3">
                  <svg
                    width="32"
                    height="32"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    {volumeIndicator.level === 0 ? (
                      <>
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                        <line x1="23" y1="9" x2="17" y2="15" />
                        <line x1="17" y1="9" x2="23" y2="15" />
                      </>
                    ) : (
                      <>
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                        <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                        <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                      </>
                    )}
                  </svg>
                  <div className="w-24 h-2 bg-white/30 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-white rounded-full transition-all duration-100"
                      style={{ width: `${volumeIndicator.level * 100}%` }}
                    />
                  </div>
                </div>
              </div>
              <span className="mt-2 text-lg font-bold text-white">
                {Math.round(volumeIndicator.level * 100)}%
              </span>
            </div>
          </div>
        )}

        {/* ── Loading/Buffering/Seeking Overlay ─────────────────── */}
        {(loading || buffering || isSeeking) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/50 pointer-events-none z-[15]">
            <Loader2 className="w-16 h-16 animate-spin text-cobalt" />
            <p className="mt-4 text-sm text-white/80">
              {loading ? 'Loading video...' : isSeeking ? 'Seeking...' : 'Buffering...'}
            </p>
          </div>
        )}

        {/* ── Error Overlay ──────────────────────────────────────── */}
        {error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/90 text-white p-8 z-[15]">
            <svg
              className="w-16 h-16 mb-4 text-flag"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <h3 className="font-display text-2xl font-bold mb-2">Playback Error</h3>
            <p className="text-ink-2">{error}</p>
            {mobile && (
              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  className="min-h-[44px] rounded-[var(--radius-sm)] bg-cobalt px-5 text-sm font-semibold text-on-accent"
                  onClick={() => {
                    setError(null)
                    setRetryKey((k) => k + 1)
                  }}
                >
                  Retry
                </button>
                {servers.length > 1 && (
                  <button
                    type="button"
                    className="min-h-[44px] rounded-[var(--radius-sm)] border border-white/40 px-5 text-sm font-semibold"
                    onClick={() => changeServer((selectedServer + 1) % servers.length)}
                  >
                    Try another server
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* ── Episode End Overlay ─────────────────────────────── */}
        {showNextEpisodeOverlay && (
          <div
            className="absolute inset-0 z-50 flex items-center justify-center bg-black/70"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-col items-center gap-6">
              {/* Play Again button */}
              <button
                onClick={handlePlayAgain}
                className="flex items-center gap-3 text-white font-medium py-3 px-6 rounded-[var(--radius-sm)] transition-all duration-150 hover:bg-white/[0.12]"
                style={{
                  background: 'rgba(255,255,255,0.08)',
                  border: '1px solid var(--color-rule)',
                }}
              >
                <RotateCcw size={20} />
                Play Again
              </button>

              {/* Next Episode section */}
              {playerSettings.autoPlayNext && hasNextEpisode && (
                <div className="flex flex-col items-center gap-3">
                  <p className="text-sm text-white/70">
                    Episode{' '}
                    {episodes?.[currentEpisodeIndex + 1]?.number ??
                      (currentEpisode != null ? currentEpisode + 1 : '?')}{' '}
                    in {countdown}s
                  </p>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => {
                        setShowNextEpisodeOverlay(false)
                        onNextEpisode?.()
                      }}
                      className="flex items-center gap-2 text-white font-semibold py-3 px-6 rounded-[var(--radius-sm)] transition-all duration-150"
                      style={{
                        background: 'var(--color-cobalt)',
                        boxShadow: 'none',
                      }}
                    >
                      <SkipForward size={20} />
                      Play Next Episode
                    </button>
                    <button
                      onClick={() => setShowNextEpisodeOverlay(false)}
                      className="py-3 px-4 text-white rounded-[var(--radius-sm)] transition-all duration-150 hover:bg-white/[0.12] text-sm"
                      style={{
                        background: 'rgba(255,255,255,0.08)',
                        border: '1px solid var(--color-rule)',
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {(!playerSettings.autoPlayNext || !hasNextEpisode) && (
                <button
                  onClick={() => setShowNextEpisodeOverlay(false)}
                  className="text-sm text-white/50 hover:text-white/80 transition-colors"
                >
                  Dismiss
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── Episode Sidebar ──────────────────────────────────────── */}
      {!mobile && episodes && episodes.length > 0 && (
        <div
          className="flex-shrink-0 flex flex-col overflow-hidden transition-[width] duration-300"
          style={{
            width: showSidebar ? '320px' : '0px',
            background: 'var(--color-sheet)',
            borderLeft: '1px solid var(--color-rule)',
            backdropFilter: 'none',
            WebkitBackdropFilter: 'none',
            transitionTimingFunction: 'cubic-bezier(0.16, 1, 0.3, 1)',
          }}
        >
          {/* Header */}
          <div
            className="flex items-center justify-between flex-shrink-0 min-w-[320px]"
            style={{
              padding: '18px 16px 14px',
              borderBottom: '1px solid var(--color-rule)',
            }}
          >
            <span className="font-display font-bold text-[22px] text-ink">Episodes</span>
            <button
              className="flex items-center justify-center w-[30px] h-[30px] rounded-full transition-all duration-[120ms] hover:bg-white/[0.12]"
              style={{
                background: 'rgba(255, 255, 255, 0.06)',
                border: 'none',
                color: 'var(--color-ink-2)',
              }}
              onClick={() => setShowSidebar(false)}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>

          {/* Season tabs (only if >26 episodes) */}
          {seasonCount > 1 && (
            <div
              className="flex gap-1 flex-shrink-0 min-w-[320px] overflow-x-auto"
              style={{
                padding: '12px 16px',
                borderBottom: '1px solid var(--color-rule)',
                scrollbarWidth: 'none',
              }}
            >
              {Array.from({ length: seasonCount }, (_, i) => (
                <button
                  key={i}
                  className={`py-[5px] px-[14px] whitespace-nowrap transition-all duration-[120ms] text-xs font-semibold ${
                    activeSeason === i ? '' : 'hover:text-ink hover:bg-hover'
                  }`}
                  style={
                    activeSeason === i
                      ? {
                          background: 'var(--color-cobalt)',
                          borderColor: 'var(--color-cobalt)',
                          color: 'var(--color-on-accent)',
                          border: '1px solid var(--color-cobalt)',
                          boxShadow: 'none',
                        }
                      : {
                          background: 'transparent',
                          border: '1px solid var(--color-rule)',
                          color: 'var(--color-ink-2)',
                        }
                  }
                  onClick={() => setActiveSeason(i)}
                >
                  S{i + 1}
                </button>
              ))}
            </div>
          )}

          {/* Episode list */}
          <div
            className="flex-1 overflow-y-auto p-2 min-w-[320px]"
            style={{ scrollbarWidth: 'thin', scrollbarColor: 'var(--color-rule) transparent' }}
          >
            {seasonEpisodes.map((ep) => {
              const isActive = currentEpisode === ep.number
              return (
                <div
                  key={ep.id}
                  ref={isActive ? sidebarEpisodeRef : null}
                  className={`flex items-center gap-[10px] cursor-pointer transition-all duration-[120ms] border-t border-rule ${
                    isActive ? '' : 'hover:bg-hover'
                  }`}
                  style={{
                    padding: '8px',
                    boxShadow: isActive ? 'inset 3px 0 0 var(--color-cobalt)' : undefined,
                    background: isActive ? 'var(--color-current)' : undefined,
                  }}
                  onClick={() => onEpisodeSelect?.(ep.id)}
                >
                  {/* Thumbnail */}
                  <div
                    className="w-[110px] h-[62px] overflow-hidden flex-shrink-0 relative"
                    style={{ background: 'var(--color-raised)' }}
                  >
                    {ep.thumbnail || posterUrl ? (
                      <img
                        src={ep.thumbnail || posterUrl}
                        alt=""
                        className="w-full h-full object-cover block"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-ink-2 font-mono text-xs">
                        EP {ep.number}
                      </div>
                    )}
                    {/* Now-playing bars */}
                    {isActive && (
                      <div
                        className="absolute inset-0 flex items-center justify-center"
                        style={{ background: 'rgba(0, 0, 0, 0.55)' }}
                      >
                        <div className="flex items-end gap-[2px] h-4">
                          {[8, 14, 10, 6].map((h, i) => (
                            <span
                              key={i}
                              className="block w-[3px] rounded-[1px]"
                              style={{
                                background: 'var(--color-cobalt)',
                                height: `${h}px`,
                                animation: `barBounce 0.8s ease-in-out infinite`,
                                animationDelay: `${i * 0.15}s`,
                              }}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Info */}
                  <div className="flex-1 min-w-0">
                    <div
                      className="mb-[2px] uppercase tracking-[0.05em]"
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: '0.65rem',
                        color: isActive ? 'var(--color-cobalt)' : 'var(--color-ink-2)',
                      }}
                    >
                      Episode {ep.number}
                    </div>
                    <div
                      className="font-bold leading-[1.25] line-clamp-2"
                      style={{
                        fontFamily: 'var(--font-display)',
                        fontSize: '0.9375rem',
                        color: 'var(--color-ink)',
                      }}
                    >
                      {ep.title || `Episode ${ep.number}`}
                    </div>
                    {isActive && sources[0]?.episode_synopsis && (
                      <p className="mt-1 text-[0.7rem] leading-snug line-clamp-4 text-ink-2">
                        {sources[0].episode_synopsis}
                      </p>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Global keyframe animation for now-playing bars */}
      <style>{`
        @keyframes barBounce {
          0%, 100% { transform: scaleY(0.5); }
          50% { transform: scaleY(1); }
        }
      `}</style>
    </div>
  )
}
