/**
 * Phone-as-remote for a paired Mac. Mock: design/files/zine-remote.html.
 * The Mac reports presence (~1 s while playing) and obeys `remote` commands
 * (hooks/useRemoteControl.ts); this screen only renders that state and sends.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { Maximize, Pause, Play, RotateCw, SkipBack, SkipForward, Volume2, VolumeX, WifiOff } from 'lucide-react'
import { PairMac, SeekBack10, SeekFwd10, SkipIntro } from '@/components/ui/OtakuIcons'
import { useSyncStore } from '@/store/syncStore'
import {
  formatSynced,
  syncRemote,
  syncSend,
  type HandoffData,
  type PresenceData,
  type RemoteAction,
  type SyncDevice,
} from '@/utils/sync-commands'
import { getContinueWatchingWithDetails, type ContinueWatchingEntry } from '@/utils/tauri-commands'
import { fmtClock, remoteScreen } from '@/utils/remote'
import { notifyError } from '@/utils/notify'

const iconBtn =
  'grid h-12 w-12 place-items-center text-ink hover:bg-hover active:opacity-70 disabled:cursor-not-allowed disabled:opacity-40'
const btn =
  'inline-flex min-h-[44px] items-center justify-center gap-2 border border-rule-strong px-3 text-[14px] font-semibold text-ink hover:bg-hover active:opacity-80 disabled:cursor-not-allowed disabled:opacity-40'

const CHIP = {
  lan: { label: 'LAN', dot: 'bg-cobalt' },
  relay: { label: 'Relay', dot: 'bg-cobalt' },
  offline: { label: 'Offline', dot: 'bg-flag' },
  reconnecting: { label: 'Reconnecting…', dot: 'border-2 border-ink-2 bg-transparent' },
} as const

function Bar({ chip, onBack }: { chip: keyof typeof CHIP; onBack: () => void }) {
  const c = CHIP[chip]
  return (
    // Stands in for the app bar on phone, so it takes the top safe area.
    <header
      className="flex min-h-[52px] items-center gap-1 border-b border-rule bg-paper pr-2 pb-1 pl-1"
      style={{ paddingTop: 'max(var(--sat, 0px), 4px)' }}
    >
      <button type="button" onClick={onBack} className="min-h-[44px] px-3 text-[15px] text-cobalt">
        ‹ Back
      </button>
      <h1 className="min-w-0 flex-1 font-display text-[19px] leading-tight font-bold text-ink">Remote</h1>
      <span
        className="inline-flex min-h-[32px] max-w-[60%] items-center gap-1.5 border border-rule px-2.5 text-[13px] font-semibold text-ink-2"
        role="status"
        aria-label={`Connection: ${c.label}`}
      >
        <span className={`h-2 w-2 flex-none rounded-full ${c.dot}`} aria-hidden="true" />
        <PairMac size={16} className="flex-none" aria-hidden="true" />
        <span className="truncate">{c.label}</span>
      </span>
    </header>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <div className="flex flex-col items-start gap-3 px-5 py-7">{children}</div>
}

/** A range input that follows `value` until touched, and sends once on release. */
function Slider({
  value,
  max,
  label,
  valueText,
  disabled,
  onCommit,
  onDrag,
}: {
  value: number
  max: number
  label: string
  valueText: (v: number) => string
  disabled: boolean
  onCommit: (v: number) => void
  onDrag?: (v: number | null) => void
}) {
  const [drag, setDrag] = useState<number | null>(null)
  const shown = drag ?? value
  const pct = max > 0 ? Math.min(100, (shown / max) * 100) : 0
  const commit = () => {
    if (drag === null) return
    onCommit(drag)
    setDrag(null)
    onDrag?.(null)
  }
  return (
    <input
      type="range"
      min={0}
      max={max}
      step={1}
      value={shown}
      disabled={disabled}
      aria-label={label}
      aria-valuetext={valueText(shown)}
      onChange={(e) => {
        const v = Number(e.target.value)
        setDrag(v)
        onDrag?.(v)
      }}
      onPointerUp={commit}
      onTouchEnd={commit}
      onKeyUp={commit}
      onBlur={commit}
      className="h-11 w-full cursor-pointer appearance-none bg-transparent disabled:cursor-not-allowed [&::-webkit-slider-runnable-track]:h-1 [&::-webkit-slider-runnable-track]:bg-[linear-gradient(90deg,var(--color-cobalt)_var(--p),var(--color-rule)_var(--p))] [&::-webkit-slider-thumb]:-mt-[7px] [&::-webkit-slider-thumb]:h-[18px] [&::-webkit-slider-thumb]:w-[18px] [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-paper [&::-webkit-slider-thumb]:bg-ink"
      style={{ ['--p' as string]: `${pct}%` }}
    />
  )
}

function NowPlaying({
  d,
  p,
  dim,
  send,
}: {
  d: SyncDevice
  p: PresenceData
  dim: boolean
  send: (a: RemoteAction, v?: number) => void
}) {
  const [seekDrag, setSeekDrag] = useState<number | null>(null)
  const dur = Math.max(0, Math.round(p.duration ?? 0))
  const pos = Math.min(dur || Infinity, Math.max(0, Math.round(seekDrag ?? p.position ?? 0)))
  const vol = Math.round((p.muted ? 0 : (p.volume ?? 1)) * 100)
  const playing = p.playing ?? false
  return (
    <div className={`flex flex-col gap-3.5 px-5 pt-4 pb-5 ${dim ? '[&>*:not(:first-child)]:opacity-45' : ''}`}>
      <div className="relative aspect-video overflow-hidden border border-rule bg-raised">
        {p.poster && <img src={p.poster} alt="" className="h-full w-full object-cover" />}
        <span className="absolute bottom-0 left-0 max-w-full bg-[#121316] px-2.5 py-1.5 text-[12px] leading-tight font-semibold text-[#edebe6]">
          {playing ? 'Playing' : 'Paused'} on {d.name}
          {p.incognito && ' · Incognito'}
        </span>
      </div>
      <h2 className="font-display text-[26px] leading-[1.12] font-bold tracking-[-0.01em] text-ink">{p.title}</h2>
      {(p.episodeNumber || p.episodeTitle) && (
        <p className="-mt-2 text-[15px] text-ink-2">
          {[p.episodeNumber && `Episode ${p.episodeNumber}`, p.episodeTitle].filter(Boolean).join(' · ')}
        </p>
      )}
      <div>
        <Slider
          value={pos}
          max={dur || 1}
          label="Seek"
          valueText={(v) => `${fmtClock(v)} of ${fmtClock(dur)}`}
          disabled={dim || !dur}
          onCommit={(v) => send('seek', v)}
          onDrag={setSeekDrag}
        />
        <div className="-mt-1.5 flex justify-between font-mono text-[13px] font-semibold text-ink-2 tabular-nums">
          <span>{fmtClock(pos)}</span>
          <span>−{fmtClock(Math.max(0, dur - pos))}</span>
        </div>
      </div>
      <div className="flex items-center justify-between">
        <button type="button" className={iconBtn} aria-label="Previous episode" disabled={dim} onClick={() => send('prev')}>
          <SkipBack size={24} />
        </button>
        <button type="button" className={iconBtn} aria-label="Back 10 seconds" disabled={dim} onClick={() => send('seek-by', -10)}>
          <SeekBack10 size={24} />
        </button>
        <button
          type="button"
          className="grid h-[72px] w-[72px] place-items-center rounded-full bg-ink text-paper active:opacity-80 disabled:cursor-not-allowed"
          aria-label={playing ? 'Pause' : 'Play'}
          disabled={dim}
          onClick={() => send(playing ? 'pause' : 'play')}
        >
          {playing ? <Pause size={28} /> : <Play size={28} />}
        </button>
        <button type="button" className={iconBtn} aria-label="Forward 10 seconds" disabled={dim} onClick={() => send('seek-by', 10)}>
          <SeekFwd10 size={24} />
        </button>
        <button type="button" className={iconBtn} aria-label="Next episode" disabled={dim} onClick={() => send('next')}>
          <SkipForward size={24} />
        </button>
      </div>
      {p.hasSkip && (
        <button type="button" className={`${btn} self-center`} disabled={dim} onClick={() => send('skip-intro')}>
          <SkipIntro size={18} aria-hidden="true" />
          {p.skipLabel || 'Skip intro'}
        </button>
      )}
      <div className="grid grid-cols-[44px_minmax(0,1fr)_24px] items-center gap-2 text-ink-2">
        <button
          type="button"
          className="grid h-11 w-11 place-items-center text-ink hover:bg-hover disabled:cursor-not-allowed"
          aria-label={p.muted ? 'Unmute' : 'Mute'}
          aria-pressed={p.muted ?? false}
          disabled={dim}
          onClick={() => send('mute', p.muted ? 0 : 1)}
        >
          {p.muted ? <VolumeX size={22} /> : <Volume2 size={22} />}
        </button>
        <Slider
          value={vol}
          max={100}
          label="Mac volume"
          valueText={(v) => `${v}%`}
          disabled={dim}
          onCommit={(v) => send('volume', v / 100)}
        />
        <Volume2 size={20} aria-hidden="true" />
      </div>
      <button type="button" className={`${btn} self-end`} disabled={dim} onClick={() => send('fullscreen')}>
        <Maximize size={18} aria-hidden="true" />
        Fullscreen on Mac
      </button>
    </div>
  )
}

/** "Nothing playing": the phone's Continue Watching, each playable on the Mac. */
function Picks({ d, onFail }: { d: SyncDevice; onFail: () => void }) {
  const [list, setList] = useState<ContinueWatchingEntry[] | null>(null)
  useEffect(() => {
    let live = true
    getContinueWatchingWithDetails(3)
      .then((r) => live && setList(r))
      .catch(() => live && setList([]))
    return () => {
      live = false
    }
  }, [])
  const play = (e: ContinueWatchingEntry) => {
    // A finished episode lets the Mac pick the next one, like Continue Watching does.
    const data: HandoffData = e.completed
      ? { mediaId: e.media.id }
      : { mediaId: e.media.id, episodeId: e.episode_id, position: e.progress_seconds }
    syncSend('handoff', data)
      .then((n) => n || onFail())
      .catch((err) => {
        notifyError('Sync', String(err))
        onFail()
      })
  }
  return (
    <Empty>
      <h2 className="font-display text-[24px] leading-[1.15] font-bold text-ink">Nothing is playing on {d.name}</h2>
      <p className="text-[15px] text-ink-2">Pick something and it starts on the Mac.</p>
      {list && list.length > 0 && (
        <ul className="mt-2 w-full">
          {list.map((e) => (
            <li
              key={e.media.id}
              className="grid grid-cols-[56px_minmax(0,1fr)_auto] items-center gap-3 border-t border-rule py-3"
            >
              {e.media.cover_url ? (
                <img src={e.media.cover_url} alt="" className="h-14 w-14 object-cover" />
              ) : (
                <span className="h-14 w-14 bg-raised" />
              )}
              <span className="min-w-0">
                <b className="block truncate font-display text-[16px] leading-tight text-ink">{e.media.title}</b>
                <small className="text-[13px] text-ink-2">
                  {e.completed ? 'Next episode' : `Continue · Episode ${e.episode_number}`}
                </small>
              </span>
              <button type="button" className={btn} aria-label={`Play ${e.media.title} on Mac`} onClick={() => play(e)}>
                <Play size={16} aria-hidden="true" />
                Play
              </button>
            </li>
          ))}
        </ul>
      )}
      <Link to="/library" className="inline-flex min-h-[44px] items-center font-semibold text-cobalt underline">
        Browse library
      </Link>
    </Empty>
  )
}

export function Remote({ d, onBack }: { d?: SyncDevice; onBack: () => void }) {
  const refresh = useSyncStore((s) => s.refresh)
  // Set to the presence on screen when a send reached nobody; cleared by the next presence.
  const [failedOn, setFailedOn] = useState<{ p: PresenceData | null | undefined } | null>(null)
  const [wasConnected, setWasConnected] = useState(!!d?.connected)
  if (d?.connected && !wasConnected) setWasConnected(true)

  const sendFailed = failedOn !== null && failedOn.p === d?.presence
  const screen = remoteScreen(d, { sendFailed, wasConnected })
  const fail = () => setFailedOn({ p: d?.presence })
  const send = (a: RemoteAction, v?: number) => {
    syncRemote(a, v)
      .then((n) => n || fail())
      .catch((e) => {
        notifyError('Sync', String(e))
        fail()
      })
  }
  const retry = () => {
    setFailedOn(null)
    void refresh()
  }

  if (!d || screen === 'offline')
    return (
      <div className="mx-auto max-w-[640px]">
        <Bar chip="offline" onBack={onBack} />
        <Empty>
          <WifiOff size={36} className="text-ink-2" aria-hidden="true" />
          <h2 className="font-display text-[24px] leading-[1.15] font-bold text-ink">
            {d ? `${d.name} is offline` : 'Device removed'}
          </h2>
          {d && (
            <p className="text-[15px] text-ink-2">
              Last seen {formatSynced(d.lastSynced)}. Open Otaku on the Mac, or check both devices are signed in to the
              relay.
            </p>
          )}
          <button
            type="button"
            onClick={retry}
            className="inline-flex min-h-[48px] items-center gap-2 bg-cobalt px-4 text-[15px] font-semibold text-on-accent active:opacity-80"
          >
            <RotateCw size={18} aria-hidden="true" />
            Try again
          </button>
        </Empty>
      </div>
    )

  const p = d.presence
  return (
    <div className="mx-auto max-w-[640px]">
      <Bar chip={screen === 'reconnecting' ? 'reconnecting' : (d.via ?? 'relay')} onBack={onBack} />
      {screen === 'reconnecting' && (
        <p role="status" className="flex items-center gap-2.5 border-b border-rule bg-raised px-5 py-3 text-[14px] text-ink">
          <span
            className="h-[18px] w-[18px] flex-none animate-spin rounded-full border-2 border-rule border-t-ink motion-reduce:animate-none"
            aria-hidden="true"
          />
          <span className="flex-1">Lost the connection. Reconnecting…</span>
          {sendFailed && (
            <button type="button" onClick={retry} className="min-h-[44px] font-semibold text-cobalt">
              Retry
            </button>
          )}
        </p>
      )}
      {p?.title ? (
        <NowPlaying d={d} p={p} dim={screen === 'reconnecting'} send={send} />
      ) : screen === 'idle' ? (
        <Picks d={d} onFail={fail} />
      ) : null}
    </div>
  )
}
