/**
 * You hub (phone only): the fifth tab. Mock: design/files/you.html.
 * Gives the screens that have no tab on the phone a home: History, Stats,
 * Downloads, Schedule, Notifications, Settings, Logs and About.
 */

import { createFileRoute, Link } from '@tanstack/react-router'
import { useEffect, useState, type ReactNode } from 'react'
import { getVersion } from '@tauri-apps/api/app'
import {
  Activity,
  Bell,
  CalendarDays,
  ChartColumn,
  ChevronRight,
  Download,
  History,
  Info,
  Library,
  Settings,
  Terminal,
} from 'lucide-react'
import { KanaMark } from '@/components/ui/Logo'
import {
  getReadingStatsSummary,
  getTotalStorageUsed,
  getWatchStatsSummary,
  type ReadingStatsSummary,
  type WatchStatsSummary,
} from '@/utils/tauri-commands'
import { useDownloadStatus } from '@/hooks/useDownloadStatus'
import { PairMac } from '@/components/ui/OtakuIcons'
import { useSyncEnabled, useSyncStore } from '@/store/syncStore'
import { PlayingOnMacBar } from '@/components/sync/PlayingOnMacBar'
import { syncLabel } from '@/utils/sync-commands'
import { useNotificationStore } from '@/store/notificationStore'
import { isReleaseSummaryNotification } from '@/components/notifications/ReleaseRadarGroupCard'
import { ApiStatusIndicator } from '@/components/layout/ApiStatusIndicator'

export const Route = createFileRoute('/you')({
  component: YouHub,
})

const numberFormat = new Intl.NumberFormat()

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 MB'
  const gb = bytes / 1024 ** 3
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`
}

function Tile({
  to,
  icon,
  title,
  meta,
}: {
  to: string
  icon: ReactNode
  title: string
  meta: ReactNode
}) {
  return (
    <Link
      to={to}
      className="flex min-h-[104px] flex-col gap-2 border-r border-b border-rule p-3.5 active:bg-hover"
    >
      <span className="text-cobalt" aria-hidden="true">
        {icon}
      </span>
      <span>
        <span className="block font-display text-[20px] leading-tight font-semibold text-ink">
          {title}
        </span>
        <span className="mt-1 block text-[13px] text-ink-2">{meta}</span>
      </span>
    </Link>
  )
}

function Row({
  to,
  icon,
  title,
  sub,
  end,
}: {
  to: string
  icon: ReactNode
  title: string
  sub: string
  end?: ReactNode
}) {
  return (
    <Link
      to={to}
      className="flex min-h-[56px] items-center gap-3 border-b border-rule py-2.5 active:bg-hover"
    >
      <span
        className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center text-ink"
        aria-hidden="true"
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold text-ink">{title}</span>
        <span className="block truncate text-[13px] text-ink-2">{sub}</span>
      </span>
      {end}
      <ChevronRight size={18} className="shrink-0 text-ink-3" aria-hidden="true" />
    </Link>
  )
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex-1 border-r border-rule py-3 text-center last:border-r-0">
      <div className="font-display text-[28px] leading-none font-bold text-ink">{value}</div>
      <div className="mt-1.5 text-[13px] text-ink-2">{label}</div>
    </div>
  )
}

function SectionHead({ children }: { children: ReactNode }) {
  return <h2 className="mx-4 mt-6 mb-2 font-display text-[19px] text-ink-2 italic">{children}</h2>
}

function YouHub() {
  const [version, setVersion] = useState('')
  const [watch, setWatch] = useState<WatchStatsSummary | null>(null)
  const [reading, setReading] = useState<ReadingStatsSummary | null>(null)
  const [storage, setStorage] = useState<number | null>(null)
  const { activeCount } = useDownloadStatus()
  const sync = useSyncStore((s) => s.status)
  const syncOn = useSyncEnabled()
  const watchSync = useSyncStore((s) => s.watch)
  useEffect(() => (syncOn ? watchSync() : undefined), [watchSync, syncOn])
  const unread = useNotificationStore(
    (s) =>
      s.notifications.filter((n) => !n.read && !n.dismissed && !isReleaseSummaryNotification(n))
        .length
  )

  useEffect(() => {
    getVersion()
      .then(setVersion)
      .catch(() => setVersion(''))
    getWatchStatsSummary()
      .then(setWatch)
      .catch(() => setWatch(null))
    getReadingStatsSummary()
      .then(setReading)
      .catch(() => setReading(null))
    getTotalStorageUsed()
      .then(setStorage)
      .catch(() => setStorage(null))
  }, [])

  const hours = watch ? Math.round(watch.total_time_seconds / 3600) : null

  return (
    <div className="pb-8">
      <p className="mx-4 border-b-2 border-rule-strong pt-3 pb-3 font-display text-[17px] leading-snug text-ink-2 italic">
        Everything that isn't a tab: activity, sync and the app itself
      </p>
      <section
        className="mx-4 flex items-center gap-3 border-b-2 border-rule-strong py-4"
        aria-label="Profile"
      >
        <KanaMark label="Otaku logo" className="h-14 w-14 shrink-0" />
        <div>
          <div className="font-display text-[34px] leading-none font-bold text-ink">Otaku</div>
          <div className="mt-1 font-mono-code text-[13px] text-ink-3">
            {version ? `v${version}` : '\u00a0'}
          </div>
        </div>
      </section>

      <section className="mx-4 flex border-b border-rule" aria-label="Your totals">
        <Stat value={hours === null ? '–' : `${numberFormat.format(hours)}h`} label="Watched" />
        <Stat
          value={watch ? numberFormat.format(watch.episodes_completed) : '–'}
          label="Episodes"
        />
        <Stat
          value={reading ? numberFormat.format(reading.total_chapters_completed) : '–'}
          label="Chapters"
        />
      </section>

      <SectionHead>Activity</SectionHead>
      <div className="mx-4 grid grid-cols-2 border-t border-l border-rule">
        <Tile to="/history" icon={<History size={22} />} title="History" meta="Watched and read" />
        <Tile
          to="/stats"
          icon={<ChartColumn size={22} />}
          title="Stats"
          meta="Your watch and read stats"
        />
        <Tile
          to="/downloads"
          icon={<Download size={22} />}
          title="Downloads"
          meta={
            <>
              {storage === null ? 'Offline library' : `${formatBytes(storage)} used`}
              {activeCount > 0 && ` · ${activeCount} active`}
            </>
          }
        />
        <Tile
          to="/schedule"
          icon={<CalendarDays size={22} />}
          title="Schedule"
          meta="Airing this week"
        />
        <Tile
          to="/notifications"
          icon={<Bell size={22} />}
          title="Notifications"
          meta={unread > 0 ? `${unread} unread` : 'All caught up'}
        />
        <Tile to="/library" icon={<Library size={22} />} title="Library" meta="Your saved titles" />
      </div>

      {/* Pair & sync is opt-in (Settings › Pair & sync): no entry while it is off. */}
      {syncOn && (
        <>
          <SectionHead>Sync</SectionHead>
          <nav className="mx-4 border-t border-rule" aria-label="Sync">
            <Row
              to="/pair"
              icon={<PairMac size={18} />}
              title={sync?.devices.length ? 'Devices & sync' : 'Pair with Mac'}
              sub={sync ? syncLabel(sync) : 'Sync progress, library and stats'}
              end={
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    sync?.state === 'synced'
                      ? 'bg-[var(--color-green)]'
                      : sync?.state === 'error'
                        ? 'bg-flag'
                        : sync && sync.state !== 'idle'
                          ? 'bg-[var(--color-warn)]'
                          : 'bg-ink-3'
                  }`}
                />
              }
            />
          </nav>
        </>
      )}

      <SectionHead>App</SectionHead>
      <nav className="mx-4 border-t border-rule" aria-label="App">
        <Row
          to="/settings"
          icon={<Settings size={18} />}
          title="Settings"
          sub="Appearance, playback, reader, privacy"
        />
        <Row
          to="/logs"
          icon={<Terminal size={18} />}
          title="Logs"
          sub="View error logs and debug information"
        />
        <Row
          to="/settings"
          icon={<Info size={18} />}
          title="About"
          sub={version ? `Version ${version}, licences, links` : 'Version, licences, links'}
        />
      </nav>

      <SectionHead>Connectivity</SectionHead>
      {/* Stacked: the inline status is a multi-row block, so it can't share a row with the title. */}
      <div className="mx-4 border-y border-rule py-3">
        <div className="mb-3 flex items-center gap-3">
          <span
            className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center text-ink"
            aria-hidden="true"
          >
            <Activity size={18} />
          </span>
          <span className="text-[15px] font-semibold text-ink">API status</span>
        </div>
        <ApiStatusIndicator inline />
      </div>
      <PlayingOnMacBar />
    </div>
  )
}
