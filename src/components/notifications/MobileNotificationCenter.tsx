/**
 * Mobile Notification Center
 *
 * Exports:
 * - NotificationPageContent: Standalone content (used by /notifications route on mobile)
 * - MobileNotificationCenter: Modal shell wrapping NotificationPageContent (used by TopNav on desktop small screens)
 */

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Bell, X, CheckCheck, Trash2, RefreshCw, Clock, ChevronDown } from 'lucide-react'
import { useNotificationStore, type Notification } from '@/store/notificationStore'
import {
  markNotificationRead as markReadBackend,
  markAllNotificationsRead as markAllReadBackend,
  dismissNotification as dismissBackend,
  clearAllNotifications as clearAllBackend,
  getReleaseCheckSettings,
  updateReleaseCheckSettings,
  checkForNewReleases,
  getReleaseCheckStatus,
  type ReleaseCheckSettings,
  type ReleaseCheckStatus,
  acknowledgeNewReleases,
  getCachedMediaDetails,
} from '@/utils/tauri-commands'
import { BottomSheet, SheetOption } from '@/components/ui/BottomSheet'
import { ConfirmSheet, ErrorState } from '@/components/mobile/you/ui'
import { isMobile } from '@/utils/platform'
import { PageHead } from '@/components/you/PageHead'
import { toolBtn } from '@/components/you/toolBtn'
import { SettingToggle } from '@/components/settings/SettingToggle'
import { NotificationItem } from './NotificationItem'
import {
  ReleaseRadarGroupCard,
  groupReleaseNotifications,
  isReleaseSummaryNotification,
  type ReleaseGroup,
} from './ReleaseRadarGroupCard'

/** Interval options for release checking */
const INTERVAL_OPTIONS = [
  { value: 15, label: '15 min' },
  { value: 30, label: '30 min' },
  { value: 60, label: '1 hour' },
  { value: 120, label: '2 hours' },
  { value: 360, label: '6 hours' },
]

/** Format relative time for last check */
function formatRelativeTime(timestamp: number | null): string {
  if (!timestamp) return 'Never'

  const now = Date.now()
  const diff = now - timestamp
  const seconds = Math.floor(diff / 1000)
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)

  if (seconds < 60) return 'Just now'
  if (minutes < 60) return `${minutes}m ago`
  if (hours < 24) return `${hours}h ago`
  return `${days}d ago`
}

interface MobileNotificationCenterProps {
  isOpen: boolean
  onClose: () => void
}

interface NotificationPageContentProps {
  onNavigateAway?: () => void
}

type TabType = 'all' | 'releases'

/**
 * Standalone notification content — no modal wrapper, no backdrop, no fixed positioning.
 * Used directly by the /notifications route and mounted inside MobileNotificationCenter's modal shell.
 */
export function NotificationPageContent({ onNavigateAway }: NotificationPageContentProps) {
  const [activeTab, setActiveTab] = useState<TabType>('all')
  const [isChecking, setIsChecking] = useState(false)
  const [releaseSettings, setReleaseSettings] = useState<ReleaseCheckSettings | null>(null)
  const [releaseStatus, setReleaseStatus] = useState<ReleaseCheckStatus | null>(null)
  const [showIntervalPicker, setShowIntervalPicker] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const mobile = isMobile()
  const navigate = useNavigate()

  const store = useNotificationStore()
  const { notifications } = store
  const [coverUrls, setCoverUrls] = useState<Record<string, string>>({})

  // Filter notifications by tab
  const filteredNotifications = useMemo(() => {
    if (activeTab === 'releases') {
      return notifications.filter((n) => n.source === 'release')
    }
    return notifications
  }, [notifications, activeTab])

  const releaseGroups = useMemo(() => {
    if (activeTab !== 'all' && activeTab !== 'releases') return []
    return groupReleaseNotifications(filteredNotifications, coverUrls)
  }, [activeTab, filteredNotifications, coverUrls])

  const visibleNotifications = useMemo(() => {
    const withoutSummary = filteredNotifications.filter((n) => !isReleaseSummaryNotification(n))
    if (releaseGroups.length === 0) return withoutSummary
    return withoutSummary.filter((n) => n.source !== 'release')
  }, [filteredNotifications, releaseGroups.length])

  const displayedNotificationCount =
    visibleNotifications.length +
    releaseGroups.reduce((total, group) => total + group.notifications.length, 0)

  useEffect(() => {
    const mediaIds = new Set<string>()
    for (const n of notifications) {
      const mid = n.metadata?.media_id as string | undefined
      const thumb = n.metadata?.thumbnail as string | undefined
      if (mid && !thumb && !coverUrls[mid]) mediaIds.add(mid)
    }
    if (mediaIds.size === 0) return
    Promise.all(
      Array.from(mediaIds).map(async (id) => {
        try {
          const details = await getCachedMediaDetails(id)
          if (details?.media?.cover_url) return [id, details.media.cover_url] as const
        } catch {
          /* ignore */
        }
        return null
      })
    ).then((results) => {
      const next: Record<string, string> = {}
      for (const r of results) if (r) next[r[0]] = r[1]
      if (Object.keys(next).length > 0) setCoverUrls((prev) => ({ ...prev, ...next }))
    })
  }, [notifications, coverUrls])

  // Count release notifications for badge
  const releaseCount = useMemo(() => {
    return notifications.filter(
      (n) => n.source === 'release' && !n.read && !n.dismissed && !isReleaseSummaryNotification(n)
    ).length
  }, [notifications])

  const unreadCount = notifications.filter(
    (n) => !n.read && !n.dismissed && !isReleaseSummaryNotification(n)
  ).length

  // Load release settings on mount
  useEffect(() => {
    loadReleaseData()
  }, [])

  const loadReleaseData = async () => {
    try {
      const [settings, status] = await Promise.all([
        getReleaseCheckSettings(),
        getReleaseCheckStatus(),
      ])
      setReleaseSettings(settings)
      setReleaseStatus(status)
      setLoadError(false)
    } catch (error) {
      setLoadError(true)
      console.error('Failed to load release check data:', error)
    }
  }

  // Action handlers
  const markAsRead = useCallback(
    async (id: string) => {
      store.markAsRead(id)
      try {
        await markReadBackend(id)
      } catch (error) {
        console.error('Failed to mark notification as read:', error)
      }
    },
    [store]
  )

  const markAllAsRead = useCallback(async () => {
    store.markAllAsRead()
    try {
      await markAllReadBackend()
    } catch (error) {
      console.error('Failed to mark all notifications as read:', error)
    }
  }, [store])

  const dismiss = useCallback(
    async (id: string) => {
      store.dismissNotification(id)
      try {
        await dismissBackend(id)
      } catch (error) {
        console.error('Failed to dismiss notification:', error)
      }
    },
    [store]
  )

  const clearAll = useCallback(async () => {
    store.clearAll()
    try {
      await clearAllBackend()
    } catch (error) {
      console.error('Failed to clear all notifications:', error)
    }
  }, [store])

  const handleAction = useCallback(
    (notification: Notification) => {
      if (notification.action?.route) {
        let route = notification.action.route

        // Migrate old manga routes
        const oldMangaRouteMatch = route.match(/^\/manga\/([^?]+)\?extensionId=(.+)$/)
        if (oldMangaRouteMatch) {
          const [, mangaId, extensionId] = oldMangaRouteMatch
          route = `/read?extensionId=${extensionId}&mangaId=${mangaId}`
        }

        navigate({ to: route })
      }
      markAsRead(notification.id)
      onNavigateAway?.()
    },
    [navigate, markAsRead, onNavigateAway]
  )

  const handleReleaseGroupAction = useCallback(
    (group: ReleaseGroup) => {
      const target = group.notifications[0]
      if (!target) return

      group.notifications.forEach((notification) => {
        if (!notification.read) {
          markAsRead(notification.id)
        }
      })

      if (target.action?.route) {
        navigate({ to: target.action.route })
      }
      onNavigateAway?.()
    },
    [markAsRead, navigate, onNavigateAway]
  )

  const handleReleaseGroupDismiss = useCallback(
    (group: ReleaseGroup) => {
      group.notifications.forEach((notification) => dismiss(notification.id))
    },
    [dismiss]
  )

  const handleReleaseGroupAcknowledge = useCallback(
    async (group: ReleaseGroup) => {
      if (!group.mediaId) return

      try {
        await acknowledgeNewReleases(group.mediaId, group.latestNumber ?? undefined)
      } catch (error) {
        console.error('Failed to acknowledge grouped releases:', error)
      }

      group.notifications.forEach((notification) => {
        if (!notification.read) {
          markAsRead(notification.id)
        }
      })
    },
    [markAsRead]
  )

  // Release check handlers
  const handleToggleReleaseCheck = async () => {
    if (!releaseSettings) return

    const newEnabled = !releaseSettings.enabled
    try {
      await updateReleaseCheckSettings(newEnabled, releaseSettings.interval_minutes)
      setReleaseSettings({ ...releaseSettings, enabled: newEnabled })
    } catch (error) {
      console.error('Failed to toggle release check:', error)
    }
  }

  const handleIntervalChange = async (minutes: number) => {
    if (!releaseSettings) return

    try {
      await updateReleaseCheckSettings(releaseSettings.enabled, minutes)
      setReleaseSettings({ ...releaseSettings, interval_minutes: minutes })
      setShowIntervalPicker(false)
    } catch (error) {
      console.error('Failed to update check interval:', error)
    }
  }

  const handleCheckNow = async () => {
    setIsChecking(true)
    try {
      const timeoutMs = 10 * 60 * 1000 // 10 minute frontend timeout
      const result = await Promise.race([
        checkForNewReleases(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Release check timed out')), timeoutMs)
        ),
      ])
      const status = await getReleaseCheckStatus()
      setReleaseStatus(status)

      if (result.length > 0) {
        setActiveTab('releases')
      }
    } catch (error) {
      console.error('Failed to check for releases:', error)
    } finally {
      setIsChecking(false)
    }
  }

  const currentIntervalLabel =
    INTERVAL_OPTIONS.find((o) => o.value === releaseSettings?.interval_minutes)?.label ??
    `${releaseSettings?.interval_minutes ?? 60}m`

  const tools = notifications.length > 0 && (
    <>
      <button
        type="button"
        onClick={markAllAsRead}
        className={toolBtn()}
        aria-label="Mark all as read"
      >
        <CheckCheck size={18} aria-hidden="true" />
        <span className="max-sm:sr-only">Mark all read</span>
      </button>
      <button
        type="button"
        onClick={mobile ? () => setConfirmClear(true) : clearAll}
        className={toolBtn(true)}
        aria-label="Clear all"
      >
        <Trash2 size={18} aria-hidden="true" />
        <span className="max-sm:sr-only">Clear all</span>
      </button>
    </>
  )
  const tab = (id: TabType, label: string, count: number) => (
    <button
      type="button"
      role="tab"
      aria-selected={activeTab === id}
      onClick={() => setActiveTab(id)}
      className={`inline-flex min-h-[46px] items-center gap-1.5 px-3.5 text-[15px] font-semibold ${
        activeTab === id
          ? 'text-ink shadow-[inset_0_-2px_0_var(--color-cobalt)]'
          : 'text-ink-2 hover:text-ink'
      }`}
    >
      {label}
      {count > 0 && <small className="text-xs text-ink-3">{count}</small>}
    </button>
  )

  return (
    <div
      className={`flex min-h-0 flex-col ${onNavigateAway ? '' : 'mx-auto w-full max-w-[860px] px-4 sm:px-6'}`}
    >
      {onNavigateAway ? (
        <div className="flex shrink-0 items-center gap-2 border-b-2 border-rule-strong py-4 pr-14 pl-4">
          <h2 className="flex-1 font-display text-[26px] leading-tight font-bold text-ink">
            Notifications
          </h2>
          {tools}
        </div>
      ) : (
        <PageHead
          title="Notifications"
          dek={unreadCount > 0 ? `${unreadCount} unread` : 'All caught up'}
        >
          {tools}
        </PageHead>
      )}

      <div
        role="tablist"
        aria-label="Filter"
        className={`flex shrink-0 gap-1 border-b border-rule ${onNavigateAway ? 'px-4' : ''}`}
      >
        {tab('all', 'All', unreadCount)}
        {tab('releases', 'Releases', releaseCount)}
      </div>

      {/* Release Check Controls (only on Releases tab) */}
      {activeTab === 'releases' && releaseSettings && (
        <div
          className={`flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-rule py-2 ${onNavigateAway ? 'px-4' : ''}`}
        >
          <label className="flex items-center gap-2">
            <span className="text-sm font-semibold text-ink">Auto-check</span>
            <SettingToggle value={releaseSettings.enabled} onChange={handleToggleReleaseCheck} />
          </label>
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowIntervalPicker(!showIntervalPicker)}
              aria-expanded={showIntervalPicker}
              className="inline-flex min-h-[44px] items-center gap-1 border border-rule px-3 text-sm text-ink hover:bg-hover"
            >
              Every {currentIntervalLabel}
              <ChevronDown size={14} aria-hidden="true" />
            </button>
            {showIntervalPicker && !mobile && (
              <div className="absolute top-full left-0 z-10 mt-1 w-32 border border-rule-strong bg-paper py-1">
                {INTERVAL_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => handleIntervalChange(option.value)}
                    className={`min-h-[36px] w-full px-3 text-left text-sm ${
                      releaseSettings.interval_minutes === option.value
                        ? 'bg-ink text-paper'
                        : 'text-ink-2 hover:bg-hover'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={handleCheckNow}
            disabled={isChecking}
            className={toolBtn()}
          >
            <RefreshCw size={14} className={isChecking ? 'animate-spin' : ''} aria-hidden="true" />
            {isChecking ? 'Checking' : 'Check now'}
          </button>
          {releaseStatus && releaseSettings.enabled && (
            <span className="flex items-center gap-1 text-xs text-ink-3">
              <Clock size={11} aria-hidden="true" />
              Last checked {formatRelativeTime(releaseStatus.last_check).toLowerCase()}
              {releaseStatus.items_checked > 0 && <> · {releaseStatus.items_checked} items</>}
              {releaseStatus.new_releases_found > 0 && (
                <> · {releaseStatus.new_releases_found} new</>
              )}
            </span>
          )}
        </div>
      )}

      {/* Notification List */}
      <div className="flex-1 overflow-y-auto">
        {loadError && displayedNotificationCount === 0 ? (
          <ErrorState message="Couldn't load notifications." onRetry={loadReleaseData} />
        ) : displayedNotificationCount === 0 ? (
          <div className="py-16 px-4 text-center">
            <Bell size={34} className="mx-auto mb-3 text-ink-3" aria-hidden="true" />
            <p className="font-display text-[22px] font-bold text-ink">
              {activeTab === 'releases' ? 'No release notifications' : 'No notifications yet'}
            </p>
            <p className="text-sm text-ink-3 mt-1">
              {activeTab === 'releases'
                ? 'New episodes and chapters will appear here'
                : 'Download updates and alerts will appear here'}
            </p>
          </div>
        ) : (
          <div className={onNavigateAway ? 'px-4' : ''}>
            {releaseGroups.map((group) => (
              <ReleaseRadarGroupCard
                key={group.mediaId ?? `${group.mediaType}:${group.mediaTitle}`}
                group={group}
                onDismiss={handleReleaseGroupDismiss}
                onAction={handleReleaseGroupAction}
                onAcknowledge={handleReleaseGroupAcknowledge}
              />
            ))}
            {visibleNotifications.map((notification) => (
              <NotificationItem
                key={notification.id}
                notification={notification}
                coverUrl={
                  coverUrls[(notification.metadata?.media_id as string) || ''] ||
                  (notification.metadata?.thumbnail as string)
                }
                onDismiss={dismiss}
                onAction={handleAction}
                onMarkRead={markAsRead}
              />
            ))}
          </div>
        )}
      </div>

      {mobile && releaseSettings && (
        <>
          <BottomSheet
            isOpen={showIntervalPicker}
            onClose={() => setShowIntervalPicker(false)}
            title="Check interval"
          >
            {INTERVAL_OPTIONS.map((o) => (
              <SheetOption
                key={o.value}
                checked={releaseSettings.interval_minutes === o.value}
                onClick={() => handleIntervalChange(o.value)}
              >
                {o.label}
              </SheetOption>
            ))}
          </BottomSheet>
        </>
      )}
      <ConfirmSheet
        isOpen={confirmClear}
        onClose={() => setConfirmClear(false)}
        title="Clear all notifications?"
        text="This removes every notification. It can't be undone."
        confirmLabel="Clear all"
        onConfirm={clearAll}
      />

      {/* Footer */}
      {displayedNotificationCount > 0 && (
        <div className="shrink-0 border-t border-rule px-4 py-2 text-center">
          <span className="text-xs text-ink-3">
            {displayedNotificationCount} notification
            {displayedNotificationCount !== 1 ? 's' : ''}
            {activeTab === 'all' && unreadCount > 0 && ` (${unreadCount} unread)`}
          </span>
        </div>
      )}
    </div>
  )
}

/**
 * Modal shell — wraps NotificationPageContent with backdrop, fixed positioning,
 * close button, and Escape key handler.
 */
export function MobileNotificationCenter({ isOpen, onClose }: MobileNotificationCenterProps) {
  // Handle Escape key
  useEffect(() => {
    if (!isOpen) return

    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }
    }

    document.addEventListener('keydown', handleEscape, true)
    return () => document.removeEventListener('keydown', handleEscape, true)
  }, [isOpen, onClose])

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto animate-in fade-in duration-300">
      {/* Backdrop */}
      <div className="fixed inset-0 -z-10 bg-[rgba(21,21,26,0.6)]" onClick={onClose} />

      {/* Modal Content */}
      <div
        className="relative bg-paper  max-w-lg w-full animate-in slide-in-from-bottom-4 duration-500 border-2 border-rule-strong max-h-[85vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close button (modal only) */}
        <button
          onClick={onClose}
          className="absolute top-4 right-3 z-10 flex h-11 w-11 items-center justify-center text-ink hover:bg-hover"
          aria-label="Close notifications"
        >
          <X size={20} />
        </button>

        <NotificationPageContent onNavigateAway={onClose} />
      </div>
    </div>
  )
}
