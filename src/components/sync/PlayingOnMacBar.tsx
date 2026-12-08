/**
 * Phone Home / You: "Playing on Mac" dock while a paired Mac plays something.
 * Tap opens the remote; the button pauses or resumes on the Mac. Mock: zine-remote.html (Entry).
 */
import { useEffect } from 'react'
import { Link } from '@tanstack/react-router'
import { Pause, Play } from 'lucide-react'
import { useSyncEnabled, useSyncStore } from '@/store/syncStore'
import { syncRemote } from '@/utils/sync-commands'
import { isMobile } from '@/utils/platform'

export function PlayingOnMacBar() {
  const on = useSyncEnabled()
  const watch = useSyncStore((s) => s.watch)
  const mac = useSyncStore((s) =>
    s.status?.devices.find((d) => d.role === 'mac' && d.connected && d.presence?.title)
  )
  useEffect(() => (isMobile() && on ? watch() : undefined), [watch, on])
  const p = mac?.presence
  if (!on || !isMobile() || !mac || !p?.title) return null
  const playing = p.playing ?? false
  return (
    <>
      {/* Keeps the page's last row clear of the dock. */}
      <div className="h-[68px]" aria-hidden="true" />
      <div
        data-theme="night"
        className="fixed inset-x-3 z-40 grid grid-cols-[minmax(0,1fr)_48px] items-center border border-ink bg-sheet text-ink shadow-md"
        style={{ bottom: 'calc(var(--bottom-tab-height) + var(--sab) + 8px)' }}
      >
        <Link
          to="/pair"
          search={{ remote: mac.id }}
          className="grid min-h-[56px] grid-cols-[44px_minmax(0,1fr)] items-center gap-2.5 p-1.5"
          aria-label={`Open remote: ${p.title} on ${mac.name}`}
        >
          {p.poster ? (
            <img src={p.poster} alt="" className="h-11 w-11 object-cover" />
          ) : (
            <span className="h-11 w-11 bg-raised" />
          )}
          <span className="min-w-0">
            <b className="block truncate font-display text-[16px] leading-tight">{p.title}</b>
            <small className="block truncate text-[13px] text-ink-2">
              {p.episodeNumber ? `EP ${p.episodeNumber} · ` : ''}
              {playing ? 'Playing' : 'Paused'} on {mac.name}
              {p.incognito && ' · Incognito'}
            </small>
          </span>
        </Link>
        <button
          type="button"
          className="grid h-12 w-12 place-items-center text-ink active:opacity-70"
          aria-label={playing ? 'Pause on Mac' : 'Play on Mac'}
          onClick={() => void syncRemote(playing ? 'pause' : 'play').catch(() => 0)}
        >
          {playing ? <Pause size={22} /> : <Play size={22} />}
        </button>
      </div>
    </>
  )
}
