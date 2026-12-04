import { useMemo, useState } from 'react'
import { BellRing, ChevronDown, ChevronUp, CheckCheck, X } from 'lucide-react'
import type { Notification } from '@/store/notificationStore'
import { useProxiedImage } from '@/hooks/useProxiedImage'

export interface ReleaseGroup {
  mediaId: string | null
  mediaType: 'anime' | 'manga' | null
  mediaTitle: string
  notifications: Notification[]
  thumbnail?: string
  unreadCount: number
  totalNewReleases: number
  latestNumber: number | null
  latestTimestamp: number
  actionLabel: string
  actionRoute?: string
}

function formatRelativeTime(timestamp: number): string {
  const now = Date.now()
  const diff = now - timestamp
  const seconds = Math.floor(diff / 1000)
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)

  if (days > 0) return `${days}d ago`
  if (hours > 0) return `${hours}h ago`
  if (minutes > 0) return `${minutes}m ago`
  return 'Just now'
}

function getReleaseLabel(group: ReleaseGroup): string {
  if (group.mediaType === 'manga') {
    return group.totalNewReleases === 1 ? 'New Chapter' : `${group.totalNewReleases} New Chapters`
  }

  return group.totalNewReleases === 1 ? 'New Episode' : `${group.totalNewReleases} New Episodes`
}

function getSummary(group: ReleaseGroup): string {
  const noun = group.mediaType === 'manga' ? 'chapter' : 'episode'
  const latest = group.latestNumber != null ? ` · latest ${noun} ${group.latestNumber}` : ''
  return `${group.totalNewReleases} ${noun}${group.totalNewReleases === 1 ? '' : 's'} waiting${latest}`
}

export function isReleaseSummaryNotification(notification: Notification): boolean {
  return notification.source === 'release' && notification.metadata?.is_summary === true
}

function isPerTitleReleaseNotification(notification: Notification): boolean {
  return notification.source === 'release' && !isReleaseSummaryNotification(notification)
}

export function groupReleaseNotifications(
  notifications: Notification[],
  coverUrls: Record<string, string> = {}
): ReleaseGroup[] {
  const groups = new Map<string, ReleaseGroup>()

  for (const notification of notifications) {
    if (!isPerTitleReleaseNotification(notification)) continue

    const mediaId = (notification.metadata?.media_id as string | undefined) ?? null
    const mediaTitle =
      (notification.metadata?.media_title as string | undefined) ??
      notification.title.replace(/^New\s+(Episode|Chapter)\s+Available:?\s*/i, '')
    const mediaType = ((notification.metadata?.media_type as 'anime' | 'manga' | undefined) ??
      (notification.message.toLowerCase().includes('chapter') ? 'manga' : 'anime')) as
      | 'anime'
      | 'manga'
    const key = mediaId ?? `${mediaType}:${mediaTitle}`
    const thumbnail =
      (notification.metadata?.thumbnail as string | undefined) ??
      (mediaId ? coverUrls[mediaId] : undefined)
    const latestNumber =
      typeof notification.metadata?.current_number === 'number'
        ? notification.metadata.current_number
        : null
    const newReleases =
      typeof notification.metadata?.new_releases === 'number'
        ? notification.metadata.new_releases
        : 1

    const existing = groups.get(key)
    if (existing) {
      existing.notifications.push(notification)
      existing.unreadCount += notification.read ? 0 : 1
      existing.totalNewReleases += newReleases
      existing.latestTimestamp = Math.max(existing.latestTimestamp, notification.timestamp)
      existing.latestNumber =
        existing.latestNumber == null
          ? latestNumber
          : latestNumber == null
            ? existing.latestNumber
            : Math.max(existing.latestNumber, latestNumber)
      existing.thumbnail ||= thumbnail
      if (!existing.actionRoute && notification.action?.route) {
        existing.actionRoute = notification.action.route
      }
    } else {
      groups.set(key, {
        mediaId,
        mediaType,
        mediaTitle,
        notifications: [notification],
        thumbnail,
        unreadCount: notification.read ? 0 : 1,
        totalNewReleases: newReleases,
        latestNumber,
        latestTimestamp: notification.timestamp,
        actionLabel: mediaType === 'manga' ? 'Read Now' : 'Watch Now',
        actionRoute: notification.action?.route,
      })
    }
  }

  return Array.from(groups.values()).sort((a, b) => b.latestTimestamp - a.latestTimestamp)
}

interface ReleaseRadarGroupCardProps {
  group: ReleaseGroup
  onDismiss: (group: ReleaseGroup) => void
  onAction: (group: ReleaseGroup) => void
  onAcknowledge: (group: ReleaseGroup) => void
}

export function ReleaseRadarGroupCard({
  group,
  onDismiss,
  onAction,
  onAcknowledge,
}: ReleaseRadarGroupCardProps) {
  const [expanded, setExpanded] = useState(false)
  const { src: thumbnailSrc } = useProxiedImage(group.thumbnail || '')
  const summary = useMemo(() => getSummary(group), [group])
  const badgeLabel = useMemo(() => getReleaseLabel(group), [group])

  return (
    <div
      className={`group relative border-b border-rule py-3 pr-8 pl-3 hover:bg-hover ${
        group.unreadCount > 0 ? 'shadow-[inset_3px_0_0_var(--color-cobalt)]' : ''
      }`}
    >
      <div className="flex items-start gap-3">
        {thumbnailSrc ? (
          <img
            src={thumbnailSrc}
            alt=""
            className="h-[60px] w-10 shrink-0 bg-raised object-cover"
          />
        ) : (
          <div className="flex h-[60px] w-10 shrink-0 items-center justify-center border border-rule">
            <BellRing size={18} className="text-ink-3" />
          </div>
        )}

        <div className="min-w-0 flex-1">
          <div className="mb-1 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <span className="font-display text-[13px] text-cobalt italic">
                {badgeLabel}
              </span>
              <div className="truncate font-display text-[17px] font-semibold text-ink">
                {group.mediaTitle}
              </div>
              <p className="mt-0.5 text-[13px] leading-snug text-ink-2">
                {summary}
              </p>
            </div>

            <div className="flex flex-col items-end gap-1">
              {group.unreadCount > 0 && (
                <span className="bg-cobalt px-[7px] py-[5px] text-[11px] leading-none font-semibold text-on-accent">
                  {group.unreadCount} new
                </span>
              )}
              <span className="text-xs text-ink-3">
                {formatRelativeTime(group.latestTimestamp)}
              </span>
            </div>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2">
            {group.actionRoute && (
              <button
                onClick={() => onAction(group)}
                className="min-h-[36px] bg-cobalt px-3 text-[13px] font-semibold text-on-accent hover:bg-cobalt-hover"
              >
                {group.actionLabel}
              </button>
            )}
            {group.mediaId && (
              <button
                onClick={() => onAcknowledge(group)}
                className="inline-flex min-h-[36px] items-center gap-1 border border-rule px-3 text-[13px] font-semibold text-ink hover:bg-hover"
              >
                <CheckCheck size={12} />
                Mark seen
              </button>
            )}
            {group.notifications.length > 1 && (
              <button
                onClick={() => setExpanded((value) => !value)}
                className="inline-flex min-h-[36px] items-center gap-1 border border-rule px-3 text-[13px] font-semibold text-ink hover:bg-hover"
              >
                {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                {expanded ? 'Hide details' : `${group.notifications.length} alerts`}
              </button>
            )}
          </div>

          {expanded && (
            <div className="mt-3 space-y-2 border-t border-rule pt-3">
              {group.notifications.map((notification) => (
                <div
                  key={notification.id}
                  className="px-1 py-1.5 text-[13px] text-ink-2"
                >
                  <div className="font-medium text-ink">
                    {notification.title}
                  </div>
                  {notification.message && <div className="mt-0.5">{notification.message}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <button
        onClick={() => onDismiss(group)}
        className="absolute top-2 right-1 grid h-8 w-8 place-items-center text-ink-3 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-hover hover:text-ink"
        title="Dismiss"
        aria-label="Dismiss"
      >
        <X size={14} />
      </button>
    </div>
  )
}
