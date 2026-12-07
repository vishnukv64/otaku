import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  toast: vi.fn(),
  send: vi.fn(),
  granted: vi.fn(),
  request: vi.fn(),
  invoke: vi.fn(),
  createNotification: vi.fn(() => Promise.resolve('id')),
}))

vi.mock('react-hot-toast', () => ({ default: h.toast }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: h.invoke }))
vi.mock('@/utils/tauri-commands', () => ({ createNotification: h.createNotification }))
vi.mock('@tauri-apps/plugin-notification', () => ({
  isPermissionGranted: h.granted,
  requestPermission: h.request,
  sendNotification: h.send,
}))

import {
  notifySuccess,
  notifyError,
  toastInfo,
  showEvent,
  resetNativeNotifications,
} from './notify'
import { useNotificationStore } from '@/store/notificationStore'

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('notify routing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetNativeNotifications()
    useNotificationStore.setState({ notifications: [] })
    h.invoke.mockResolvedValue(true) // desktop notifications setting on
    h.granted.mockResolvedValue(true)
  })

  it('event → native notification + bell/DB, no toast', async () => {
    notifySuccess('Auto-backup Complete', 'Backed up 3 items', { native: true })
    await flush()
    expect(h.send).toHaveBeenCalledWith({
      title: 'Auto-backup Complete',
      body: 'Backed up 3 items',
    })
    expect(h.toast).not.toHaveBeenCalled()
    expect(useNotificationStore.getState().notifications).toHaveLength(1)
    expect(h.createNotification).toHaveBeenCalledOnce()
  })

  it('confirmation → nothing visible, still in the bell list', async () => {
    notifySuccess('Dandadan', 'Added to "Watching" list')
    toastInfo('Resuming Playback', 'Resuming from 3:45')
    await flush()
    expect(h.send).not.toHaveBeenCalled()
    expect(h.toast).not.toHaveBeenCalled()
    expect(useNotificationStore.getState().notifications).toHaveLength(1) // toastOnly is not persisted
  })

  it('user error → native even without the flag', async () => {
    notifyError('Library Error', 'Failed to add')
    await flush()
    expect(h.send).toHaveBeenCalledOnce()
    expect(h.toast).not.toHaveBeenCalled()
  })

  it('denied permission → toast fallback, permission asked once', async () => {
    h.granted.mockResolvedValue(false)
    h.request.mockResolvedValue('denied')
    notifyError('Download Failed', 'No sources')
    notifySuccess('Update Available', 'v2', { native: true })
    await flush()
    expect(h.send).not.toHaveBeenCalled()
    expect(h.toast).toHaveBeenCalledTimes(2)
    expect(h.request).toHaveBeenCalledOnce()
  })

  it('desktop notifications setting off → toast fallback', async () => {
    h.invoke.mockResolvedValue(false)
    notifyError('Sync', 'boom')
    await flush()
    expect(h.send).not.toHaveBeenCalled()
    expect(h.toast).toHaveBeenCalledOnce()
  })

  it('backend event already raised natively → no duplicate, no toast', async () => {
    await showEvent({ id: 'x', type: 'success', title: 'Download Complete', message: 'EP 1' }, true)
    expect(h.send).not.toHaveBeenCalled()
    expect(h.toast).not.toHaveBeenCalled()
  })
})
