/**
 * Notification Utility
 *
 * One entry point for every user-facing message. What the user sees:
 * - Real events (`native: true`) and errors → native OS notification
 *   (macOS Notification Center, iOS/Android banner), foreground or background.
 * - Everything else (tap confirmations, "Resuming from 3:45") → no popup.
 * - Native notifications unavailable (permission denied, desktop
 *   notifications turned off in Settings) → in-app toast fallback.
 * Persisted calls (all but `toastOnly`) are always added to the bell list and DB.
 */

import toast from 'react-hot-toast'
import { createElement } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { useNotificationStore, type NotificationType } from '@/store/notificationStore'
import { createNotification } from '@/utils/tauri-commands'
import { isMobile } from '@/utils/platform'
import { isIncognito, useIncognitoStore } from '@/store/incognitoStore'
import {
  isPermissionGranted,
  requestPermission,
  sendNotification as sendSystemNotification,
} from '@tauri-apps/plugin-notification'

interface NotifyOptions {
  /** Notification title */
  title: string
  /** Notification message */
  message: string
  /** Notification type */
  type?: NotificationType
  /** Source/category of the notification */
  source?: string
  /** Action button configuration */
  action?: {
    label: string
    route?: string
  }
  /** Additional metadata */
  metadata?: Record<string, unknown>
  /** A real event (finished/failed background work, update available): show it natively */
  native?: boolean
  /** Don't add to NotificationCenter or database (ephemeral feedback) */
  toastOnly?: boolean
  /** Toast duration in ms when falling back to a toast (default: 4000) */
  duration?: number
}

export function notify(options: NotifyOptions): string {
  const id = `notify-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
  const type = options.type || 'info'

  // Incognito: nothing reaches the bell or the DB.
  if (!options.toastOnly && !isIncognito()) {
    useNotificationStore.getState().addNotification({
      id,
      type,
      title: options.title,
      message: options.message,
      timestamp: Date.now(),
      read: false,
      dismissed: false,
      source: options.source,
      action: options.action,
      metadata: options.metadata,
    })

    // Persist to database (fire-and-forget, don't block UI)
    createNotification(
      type,
      options.title,
      options.message,
      options.source,
      options.action?.label,
      options.action?.route,
      options.metadata
    ).catch((err) => {
      console.error('Failed to persist notification to database:', err)
    })
  }

  // Confirmations stay quiet; a failure is never swallowed.
  if (options.native || type === 'error') {
    void showEvent({
      id,
      type,
      title: options.title,
      message: options.message,
      duration: options.duration,
    })
  }

  return id
}

let nativeReady: Promise<boolean> | null = null

/**
 * Can we post native notifications? Asks for permission once (on the first
 * real event) and caches the answer. On desktop it also honours the
 * "Desktop notifications" setting.
 */
function nativeAllowed(): Promise<boolean> {
  nativeReady ??= (async () => {
    try {
      if (!isMobile() && !(await invoke<boolean>('get_desktop_notifications_enabled'))) return false
      if (await isPermissionGranted()) return true
      return (await requestPermission()) === 'granted'
    } catch (err) {
      console.error('Native notifications unavailable:', err)
      return false
    }
  })()
  return nativeReady
}

/** Forget the cached permission/setting (call after the Settings toggle changes). */
export function resetNativeNotifications() {
  nativeReady = null
}

/**
 * Show a real event: native notification when allowed, otherwise the in-app
 * toast. `raisedByBackend` = Rust already posted the native banner
 * (desktop + Android `emit_notification`), so only the fallback is ours.
 */
export async function showEvent(
  n: { id: string; type: NotificationType; title: string; message: string; duration?: number },
  raisedByBackend = false
) {
  if (await nativeAllowed()) {
    if (!raisedByBackend) sendSystemNotification({ title: n.title, body: n.message })
    return
  }
  showToast(n.id, n.type, n.title, n.message, n.duration)
}

const TOAST_ICON: Record<NotificationType, string> = {
  success: '✓',
  error: '✕',
  warning: '⚠',
  info: 'ℹ',
}

/** In-app toast: only the fallback for when native notifications are unavailable. */
function showToast(
  id: string,
  type: NotificationType,
  title: string,
  message: string,
  duration = 4000
) {
  toast(
    createElement(
      'div',
      { className: 'flex flex-col gap-0.5' },
      createElement('div', { className: 'font-medium' }, title),
      createElement('div', { className: 'text-sm text-[var(--color-text-secondary)]' }, message)
    ),
    {
      id,
      duration,
      icon: TOAST_ICON[type] ?? TOAST_ICON.info,
      style: {
        background: 'var(--color-bg-secondary)',
        color: 'var(--color-text-primary)',
        border: '1px solid rgba(255, 255, 255, 0.1)',
      },
    }
  )
}

/** Incognito feedback: always an in-app toast (it is about this screen, never a native banner). */
export function incognitoToast(title: string, message: string, duration = 4000) {
  showToast(`incognito-${Date.now()}`, 'info', title, message, duration)
}

/** First download while incognito: say once that downloads are kept. */
export function noteIncognitoDownload() {
  const s = useIncognitoStore.getState()
  if (!s.on || s.downloadNoted) return
  useIncognitoStore.setState({ downloadNoted: true })
  incognitoToast('Downloads are kept', 'Incognito does not hide downloaded files.', 6000)
}

/** Manual mark watched/read while incognito: blocked, says so. True = the caller must stop. */
export function blockedByIncognito(): boolean {
  if (!isIncognito()) return false
  incognitoToast('Incognito is on', 'Not saved.')
  return true
}

/** True while the app is not on screen (phone backgrounded / locked). */
export function appInBackground(): boolean {
  return document.visibilityState === 'hidden'
}

/** Native notification only, no fallback (for chatter that never deserves a toast). */
export async function sendNativeNotification(title: string, body: string) {
  if (await nativeAllowed()) sendSystemNotification({ title, body })
}

export function notifySuccess(
  title: string,
  message: string,
  options?: Partial<NotifyOptions>
): string {
  return notify({ title, message, type: 'success', ...options })
}

export function notifyError(
  title: string,
  message: string,
  options?: Partial<NotifyOptions>
): string {
  return notify({ title, message, type: 'error', ...options })
}

export function notifyInfo(
  title: string,
  message: string,
  options?: Partial<NotifyOptions>
): string {
  return notify({ title, message, type: 'info', ...options })
}

export function notifyWarning(
  title: string,
  message: string,
  options?: Partial<NotifyOptions>
): string {
  return notify({ title, message, type: 'warning', ...options })
}

/** Ephemeral feedback (e.g. "Resuming playback from 3:45"): not persisted, not shown. */
export function toastInfo(title: string, message: string, duration?: number): void {
  notify({ title, message, type: 'info', toastOnly: true, duration })
}

export function toastSuccess(title: string, message: string, duration?: number): void {
  notify({ title, message, type: 'success', toastOnly: true, duration })
}
