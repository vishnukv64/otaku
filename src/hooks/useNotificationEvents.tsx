/**
 * Notification Events Hook
 *
 * Listens to Tauri events for real-time notification updates.
 * Loads initial notifications from database and surfaces new ones natively.
 *
 * The store handles all backend sync operations - this hook just wires up
 * the event listener and provides convenience methods.
 */

import { useEffect, useCallback } from 'react'
import { listen } from '@tauri-apps/api/event'
import { useNavigate } from '@tanstack/react-router'
import {
  useNotificationStore,
  type Notification,
  type NotificationType,
} from '@/store/notificationStore'
import { isIOS } from '@/utils/platform'
import { showEvent } from '@/utils/notify'

const NOTIFICATION_EVENT = 'notification'

// Module-level Set to track shown toast IDs (persists across StrictMode remounts)
const shownToastIds = new Set<string>()

// Module-level flag to prevent multiple listeners
let listenerSetUp = false
let globalUnlisten: (() => void) | null = null

/** Notification payload from backend (slightly different structure) */
interface NotificationPayload {
  id: string
  type: NotificationType
  title: string
  message: string
  source?: string
  action?: {
    label: string
    route?: string
    callback?: string
  }
  metadata?: Record<string, unknown>
  read: boolean
  dismissed: boolean
  timestamp: number
}

/** Convert backend payload to frontend Notification */
function payloadToNotification(payload: NotificationPayload): Notification {
  return {
    id: payload.id,
    type: payload.type,
    title: payload.title,
    message: payload.message,
    timestamp: payload.timestamp,
    read: payload.read,
    dismissed: payload.dismissed,
    source: payload.source,
    action: payload.action,
    metadata: payload.metadata,
  }
}

function isReleaseSummaryNotification(notification: Notification): boolean {
  return notification.source === 'release' && notification.metadata?.is_summary === true
}

interface UseNotificationEventsReturn {
  /** Load notifications from backend */
  loadNotifications: () => Promise<void>
  /** Mark a notification as read */
  markAsRead: (id: string) => Promise<void>
  /** Mark all notifications as read */
  markAllAsRead: () => Promise<void>
  /** Dismiss a notification */
  dismiss: (id: string) => Promise<void>
  /** Clear all notifications */
  clearAll: () => Promise<void>
  /** Handle notification action (navigate or callback) */
  handleAction: (notification: Notification) => void
}

export function useNotificationEvents(): UseNotificationEventsReturn {
  const navigate = useNavigate()
  const store = useNotificationStore()

  // Load notifications from backend (delegates to store)
  const loadNotifications = useCallback(async () => {
    await store.loadNotifications()
  }, [store])

  // Mark notification as read (store handles backend sync)
  const markAsRead = useCallback(
    async (id: string) => {
      store.markAsRead(id)
    },
    [store]
  )

  // Mark all as read (store handles backend sync)
  const markAllAsRead = useCallback(async () => {
    store.markAllAsRead()
  }, [store])

  // Dismiss notification (store handles backend sync)
  const dismiss = useCallback(
    async (id: string) => {
      store.dismissNotification(id)
    },
    [store]
  )

  // Clear all notifications (store handles backend sync)
  const clearAll = useCallback(async () => {
    store.clearAll()
  }, [store])

  // Handle notification action
  const handleAction = useCallback(
    (notification: Notification) => {
      if (notification.action?.route) {
        navigate({ to: notification.action.route })
      }
      // Mark as read when action is clicked
      store.markAsRead(notification.id)
    },
    [navigate, store]
  )

  // Setup event listener and load initial data (only once globally)
  useEffect(() => {
    // Prevent multiple listeners (handles StrictMode and multiple hook calls)
    if (listenerSetUp) {
      return
    }
    listenerSetUp = true

    const setup = async () => {
      // Load initial notifications from database via store
      await store.loadNotifications()

      // Listen for new notifications (only if not already listening)
      if (globalUnlisten) {
        return
      }

      globalUnlisten = await listen<NotificationPayload>(NOTIFICATION_EVENT, (event) => {
        const payload = event.payload
        const notification = payloadToNotification(payload)

        // Check if we've already shown a toast for this notification
        if (shownToastIds.has(notification.id)) {
          return
        }

        // Mark this notification as shown
        shownToastIds.add(notification.id)

        // Add to store (uses the current store state)
        useNotificationStore.getState().addNotification(notification)

        if (isReleaseSummaryNotification(notification)) {
          return
        }

        // Native banner, foreground or background. Rust's emit_notification already
        // posted it on desktop and Android; iOS has no Rust path, so post it here.
        // A toast only when native notifications are unavailable.
        void showEvent(notification, !isIOS())
      })
    }

    setup()

    // Don't clean up the listener - it's global and should persist
    return () => {
      listenerSetUp = false
    }
  }, [store])

  return {
    loadNotifications,
    markAsRead,
    markAllAsRead,
    dismiss,
    clearAll,
    handleAction,
  }
}
