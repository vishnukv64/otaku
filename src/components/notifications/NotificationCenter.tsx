import { useState, useRef, useEffect, useCallback, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { Bell, CheckCheck, X, RefreshCw, Settings, Clock } from 'lucide-react'
import { useNavigate } from '@tanstack/react-router'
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
  getCachedMediaDetails,
  acknowledgeNewReleases,
} from '@/utils/tauri-commands'
import { toolBtn } from '@/components/you/PageHead'
import { SettingToggle } from '@/components/settings/SettingToggle'
import { NotificationItem } from './NotificationItem'
import {
  ReleaseRadarGroupCard,
  groupReleaseNotifications,
  isReleaseSummaryNotification,
  type ReleaseGroup,
} from './ReleaseRadarGroupCard'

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

/** Derive a notification category for tab filtering and badge display */
export function getNotifCategory(
  n: Notification
): 'episode' | 'chapter' | 'schedule' | 'download' | 'system' {
  // Check source first
  if (n.source === 'schedule') return 'schedule'
  if (n.source === 'release') {
    const lower = (n.title + ' ' + n.message).toLowerCase()
    if (lower.includes('ch.') || lower.includes('chapter') || lower.includes('manga'))
      return 'chapter'
    return 'episode'
  }
  if (n.source === 'download') return 'download'

  // Fallback: infer from title/message
  const lower = (n.title + ' ' + n.message).toLowerCase()
  if (lower.includes('schedule') || lower.includes('airs today')) return 'schedule'
  if (lower.includes('download')) return 'download'
  if (lower.includes('episode') || lower.includes('ep ')) return 'episode'
  if (lower.includes('chapter') || lower.includes('ch.')) return 'chapter'

  return 'system'
}

/** Interval options for release checking */
const INTERVAL_OPTIONS = [
  { value: 30, label: '30 min' },
  { value: 60, label: '1 hour' },
  { value: 120, label: '2 hours' },
  { value: 240, label: '4 hours' },
  { value: 360, label: '6 hours' },
  { value: 720, label: '12 hours' },
  { value: 1440, label: '24 hours' },
]

type TabType = 'all' | 'episode' | 'chapter' | 'schedule' | 'download' | 'system'

export function NotificationCenter() {
  const [isOpen, setIsOpen] = useState(false)
  const [activeTab, setActiveTab] = useState<TabType>('all')
  const [showSettings, setShowSettings] = useState(false)
  const [isChecking, setIsChecking] = useState(false)
  const [releaseSettings, setReleaseSettings] = useState<ReleaseCheckSettings | null>(null)
  const [releaseStatus, setReleaseStatus] = useState<ReleaseCheckStatus | null>(null)
  const [coverUrls, setCoverUrls] = useState<Record<string, string>>({})
  const buttonRef = useRef<HTMLButtonElement>(null)
  const navigate = useNavigate()

  const store = useNotificationStore()
  const { notifications } = store

  // Filter notifications by tab
  const filteredNotifications = useMemo(() => {
    if (activeTab === 'all') return notifications
    return notifications.filter((n) => getNotifCategory(n) === activeTab)
  }, [notifications, activeTab])

  const shouldGroupReleases =
    activeTab === 'all' || activeTab === 'episode' || activeTab === 'chapter'
  const releaseGroups = useMemo(() => {
    if (!shouldGroupReleases) return []
    return groupReleaseNotifications(filteredNotifications, coverUrls)
  }, [shouldGroupReleases, filteredNotifications, coverUrls])

  const visibleNotifications = useMemo(() => {
    const withoutSummary = filteredNotifications.filter((n) => !isReleaseSummaryNotification(n))
    if (releaseGroups.length === 0) return withoutSummary
    return withoutSummary.filter((n) => n.source !== 'release')
  }, [filteredNotifications, releaseGroups.length])

  const displayedNotificationCount =
    visibleNotifications.length +
    releaseGroups.reduce((total, group) => total + group.notifications.length, 0)

  // Load release settings, status, and cover URLs when panel opens
  useEffect(() => {
    if (isOpen) {
      loadReleaseData()
      // Fetch cover URLs for notifications that have media_id but no thumbnail
      const mediaIds = new Set<string>()
      for (const n of notifications) {
        const mid = n.metadata?.media_id as string | undefined
        const thumb = n.metadata?.thumbnail as string | undefined
        if (mid && !thumb && !coverUrls[mid]) mediaIds.add(mid)
      }
      if (mediaIds.size > 0) {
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
          const newCovers: Record<string, string> = {}
          for (const r of results) if (r) newCovers[r[0]] = r[1]
          if (Object.keys(newCovers).length > 0) setCoverUrls((prev) => ({ ...prev, ...newCovers }))
        })
      }
    }
  }, [isOpen, notifications])

  const loadReleaseData = async () => {
    try {
      const [settings, status] = await Promise.all([
        getReleaseCheckSettings(),
        getReleaseCheckStatus(),
      ])
      setReleaseSettings(settings)
      setReleaseStatus(status)
    } catch (error) {
      console.error('Failed to load release check data:', error)
    }
  }

  // Action handlers that update both store and backend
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
    },
    [navigate, markAsRead]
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
      setShowSettings(false)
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
        setActiveTab('episode')
      }
    } catch (error) {
      console.error('Failed to check for releases:', error)
    } finally {
      setIsChecking(false)
    }
  }

  // Calculate unread count
  const unreadCount = notifications.filter(
    (n) => !n.read && !n.dismissed && !isReleaseSummaryNotification(n)
  ).length

  // Close panel on escape key
  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsOpen(false)
        setShowSettings(false)
      }
    }

    if (isOpen) {
      document.addEventListener('keydown', handleEscape)
    }

    return () => {
      document.removeEventListener('keydown', handleEscape)
    }
  }, [isOpen])

  const handleNotificationAction = (notification: Parameters<typeof handleAction>[0]) => {
    handleAction(notification)
    setIsOpen(false)
  }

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
      setIsOpen(false)
    },
    [markAsRead, navigate]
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

  const tabs: { key: TabType; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'episode', label: 'Episodes' },
    { key: 'chapter', label: 'Chapters' },
    { key: 'schedule', label: 'Schedule' },
    { key: 'download', label: 'Downloads' },
    { key: 'system', label: 'System' },
  ]

  return (
    <>
      {/* Bell Button */}
      <button
        ref={buttonRef}
        onClick={() => setIsOpen(!isOpen)}
        className="relative grid h-11 w-11 place-items-center text-ink-2 hover:text-ink"
        aria-label="Notifications"
        title="Notifications"
      >
        <Bell size={20} />
        {unreadCount > 0 && (
          <span className="absolute top-1 right-0.5 min-w-5 h-5 px-1 bg-cobalt text-on-accent text-[11px] font-bold flex items-center justify-center">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {/* Portal: render overlay + panel outside nav stacking context */}
      {createPortal(
        <>
          {/* Overlay Backdrop */}
          <div
            className={`fixed inset-0 z-[9500] bg-[rgba(21,21,26,0.45)] transition-opacity duration-250 ${
              isOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
            }`}
            onClick={() => {
              setIsOpen(false)
              setShowSettings(false)
            }}
          />

          {/* Slide-out Panel */}
          <div
            className={`fixed top-0 right-0 bottom-0 w-[420px] max-w-[100vw] z-[9501] bg-paper border-l-2 border-rule-strong flex flex-col transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
              isOpen ? 'translate-x-0' : 'translate-x-full'
            }`}
          >
            {/* Header */}
            <div className="flex shrink-0 items-center gap-2 border-b-2 border-rule-strong px-5 pt-5 pb-3">
              <h3 className="flex-1 font-display text-[26px] leading-tight font-bold text-ink">
                Notifications
              </h3>
              {notifications.length > 0 && (
                <button
                  type="button"
                  onClick={markAllAsRead}
                  className={toolBtn()}
                  title="Mark all as read"
                >
                  <CheckCheck size={16} aria-hidden="true" />
                  <span className="text-[13px]">Mark all read</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false)
                  setShowSettings(false)
                }}
                aria-label="Close notifications"
                className="flex h-11 w-11 items-center justify-center text-ink hover:bg-hover"
              >
                <X size={20} />
              </button>
            </div>

            {/* Tabs */}
            <div
              role="tablist"
              aria-label="Filter"
              className="scrollbar-hide flex shrink-0 gap-1 overflow-x-auto border-b border-rule px-3"
            >
              {tabs.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.key}
                  onClick={() => setActiveTab(tab.key)}
                  className={`min-h-[44px] px-2.5 text-[14px] font-semibold whitespace-nowrap ${
                    activeTab === tab.key
                      ? 'text-ink shadow-[inset_0_-2px_0_var(--color-cobalt)]'
                      : 'text-ink-2 hover:text-ink'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Release Check Controls (compact bar) */}
            {releaseSettings && (
              <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule px-5 py-1.5">
                <span className="text-[13px] font-semibold text-ink">Auto-check</span>
                <SettingToggle
                  value={releaseSettings.enabled}
                  onChange={handleToggleReleaseCheck}
                />
                <div className="ml-auto flex items-center">
                  <button
                    type="button"
                    onClick={handleCheckNow}
                    disabled={isChecking}
                    aria-label="Check for new releases now"
                    title="Check for new releases now"
                    className="grid h-11 w-11 place-items-center text-ink-2 hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:text-ink-3"
                  >
                    <RefreshCw size={16} className={isChecking ? 'animate-spin' : ''} />
                  </button>
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setShowSettings(!showSettings)}
                      aria-expanded={showSettings}
                      aria-label="Release check interval"
                      title="Release check settings"
                      className="grid h-11 w-11 place-items-center text-ink-2 hover:bg-hover hover:text-ink"
                    >
                      <Settings size={16} />
                    </button>
                    {showSettings && (
                      <div className="absolute top-full right-0 z-10 mt-1 w-40 border border-rule-strong bg-paper py-1">
                        <p className="px-3 py-1.5 font-display text-[13px] text-ink-3 italic">
                          Check every
                        </p>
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
                </div>
                {releaseStatus && releaseSettings.enabled && (
                  <div className="flex w-full items-center gap-1 text-xs text-ink-3">
                    <Clock size={11} aria-hidden="true" />
                    Last checked {formatRelativeTime(releaseStatus.last_check).toLowerCase()}
                    {releaseStatus.items_checked > 0 && <> · {releaseStatus.items_checked} items</>}
                    {releaseStatus.new_releases_found > 0 && (
                      <> · {releaseStatus.new_releases_found} new</>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Notification List */}
            <div className="flex-1 overflow-y-auto" style={{ scrollbarWidth: 'thin' }}>
              {displayedNotificationCount === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 px-5 gap-3 text-ink-3 text-center">
                  <Bell size={34} aria-hidden="true" />
                  <div className="font-display text-[22px] font-bold text-ink">
                    {activeTab === 'all' ? 'No notifications yet' : `No ${activeTab} notifications`}
                  </div>
                  <div className="text-[0.8125rem]">New updates will appear here</div>
                </div>
              ) : (
                <div>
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
                      onAction={handleNotificationAction}
                      onMarkRead={markAsRead}
                    />
                  ))}
                </div>
              )}
            </div>

            {/* Footer */}
            {displayedNotificationCount > 0 && (
              <div className="px-5 py-3 border-t border-rule text-center flex-shrink-0 flex items-center justify-center gap-3">
                <span className="text-xs text-ink-3">
                  {displayedNotificationCount} notification
                  {displayedNotificationCount !== 1 ? 's' : ''}
                  {activeTab === 'all' && unreadCount > 0 && ` (${unreadCount} unread)`}
                </span>
                <button
                  onClick={clearAll}
                  className="min-h-[36px] text-xs font-semibold text-flag hover:underline"
                >
                  Clear all
                </button>
              </div>
            )}
          </div>
        </>,
        document.body
      )}
    </>
  )
}
