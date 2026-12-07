import { useState } from 'react'
import { X, Info, MoreHorizontal, Check, Trash2 } from 'lucide-react'
import { BottomSheet, SheetOption } from '@/components/ui/BottomSheet'
import { isMobile } from '@/utils/platform'
import type { Notification } from '@/store/notificationStore'
import { getNotifCategory } from './NotificationCenter'
import { useProxiedImage } from '@/hooks/useProxiedImage'

interface NotificationItemProps {
  notification: Notification
  coverUrl?: string
  onDismiss: (id: string) => void
  onAction: (notification: Notification) => void
  onMarkRead: (id: string) => void
}

/** Format relative time (e.g., "2m ago", "1h ago") */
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

/** Get badge style + label based on notification category */
function getBadgeConfig(category: ReturnType<typeof getNotifCategory>) {
  switch (category) {
    case 'episode':
      return { label: 'New episode', className: 'text-cobalt' }
    case 'chapter':
      return { label: 'New chapter', className: 'text-cobalt' }
    case 'download':
      return { label: 'Download', className: 'text-[var(--color-green)]' }
    case 'system':
    default:
      return { label: 'System', className: 'text-ink-3' }
  }
}

export function NotificationItem({
  notification,
  coverUrl,
  onDismiss,
  onAction,
  onMarkRead,
}: NotificationItemProps) {
  const handleClick = () => {
    if (!notification.read) {
      onMarkRead(notification.id)
    }
    if (notification.action) {
      onAction(notification)
    }
  }

  const [imgError, setImgError] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const mobile = isMobile()
  const category = getNotifCategory(notification)
  const badge = getBadgeConfig(category)
  const thumbnail =
    coverUrl ||
    ((notification.metadata?.thumbnail || notification.metadata?.image) as string | undefined)
  const { src: thumbnailSrc } = useProxiedImage(thumbnail || '')
  const isUnread = !notification.read
  const isRead = notification.read

  return (
    <div
      className={`
        group relative flex items-start gap-3 border-b border-rule py-3 pr-8 pl-3
        cursor-pointer hover:bg-hover
        ${isUnread ? 'shadow-[inset_3px_0_0_var(--color-cobalt)]' : ''}
      `}
      onClick={handleClick}
    >
      {/* Thumbnail or icon */}
      {thumbnailSrc && !imgError ? (
        <img
          src={thumbnailSrc}
          alt=""
          className="h-[60px] w-10 shrink-0 bg-raised object-cover"
          onError={() => setImgError(true)}
        />
      ) : (
        <div className="flex h-[60px] w-10 shrink-0 items-center justify-center border border-rule">
          <Info size={18} className="text-ink-3" />
        </div>
      )}

      {/* Content */}
      <div className="flex-1 min-w-0">
        {/* Type badge */}
        <span className={`font-display text-[13px] italic ${badge.className}`}>{badge.label}</span>

        <div
          className={`font-display text-[17px] leading-snug ${isRead ? 'font-medium text-ink-2' : 'font-semibold text-ink'}`}
        >
          {notification.title}
        </div>

        {notification.message && (
          <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-ink-2">
            {notification.message}
          </p>
        )}

        <div className="mt-1 text-xs text-ink-3">{formatRelativeTime(notification.timestamp)}</div>
      </div>

      {/* Action button */}
      {notification.action && (
        <div className="flex-shrink-0 self-center">
          <button
            onClick={(e) => {
              e.stopPropagation()
              onAction(notification)
            }}
            className="min-h-[36px] bg-cobalt px-3 text-[13px] font-semibold text-on-accent hover:bg-cobalt-hover"
          >
            {notification.action.label}
          </button>
        </div>
      )}

      {/* Dismiss button */}
      {mobile ? (
        <>
          <button
            onClick={(e) => {
              e.stopPropagation()
              setMenuOpen(true)
            }}
            aria-label="Notification actions"
            className="flex-shrink-0 -mr-1 flex h-11 w-11 items-center justify-center text-ink-2"
          >
            <MoreHorizontal size={20} />
          </button>
          <BottomSheet
            isOpen={menuOpen}
            onClose={() => setMenuOpen(false)}
            title={notification.title}
          >
            {!notification.read && (
              <SheetOption
                icon={<Check size={18} />}
                onClick={() => {
                  setMenuOpen(false)
                  onMarkRead(notification.id)
                }}
              >
                Mark as read
              </SheetOption>
            )}
            <SheetOption
              destructive
              icon={<Trash2 size={18} />}
              onClick={() => {
                setMenuOpen(false)
                onDismiss(notification.id)
              }}
            >
              Delete
            </SheetOption>
          </BottomSheet>
        </>
      ) : (
        <button
          onClick={(e) => {
            e.stopPropagation()
            onDismiss(notification.id)
          }}
          className="absolute top-2 right-1 grid h-8 w-8 place-items-center text-ink-3 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-hover hover:text-ink"
          title="Dismiss"
          aria-label="Dismiss notification"
        >
          <X size={14} />
        </button>
      )}
    </div>
  )
}
