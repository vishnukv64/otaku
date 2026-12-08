import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ invoke: vi.fn(), toast: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: h.invoke }))
vi.mock('react-hot-toast', () => ({ default: h.toast }))

import { useIncognitoStore, incognitoLatch } from './incognitoStore'
import {
  saveWatchProgress,
  getWatchProgress,
  getBatchWatchProgress,
  saveReadingProgress,
  getReadingProgress,
  startDownload,
} from '@/utils/tauri-commands'
import { notifySuccess, blockedByIncognito } from '@/utils/notify'
import { useNotificationStore } from './notificationStore'

const calls = (cmd: string) => h.invoke.mock.calls.filter(([c]) => c === cmd)

describe('incognito routing', () => {
  beforeEach(async () => {
    h.invoke.mockReset().mockResolvedValue(null)
    h.toast.mockReset()
    useNotificationStore.setState({ notifications: [] })
    await useIncognitoStore.getState().setIncognito(false)
    h.invoke.mockClear()
  })

  it('on: progress stays in memory, resume reads it first', async () => {
    await useIncognitoStore.getState().setIncognito(true)
    expect(h.invoke).toHaveBeenCalledWith('set_incognito', { on: true })

    await saveWatchProgress('m1', 'e1', 1, 700, 1440, false)
    await saveReadingProgress('m2', 'c1', 3, 12, 18, false)
    expect(calls('save_watch_progress')).toHaveLength(0)
    expect(calls('save_reading_progress')).toHaveLength(0)

    expect((await getWatchProgress('e1'))?.progress_seconds).toBe(700)
    expect((await getReadingProgress('c1'))?.current_page).toBe(12)
    expect(calls('get_watch_progress')).toHaveLength(0) // map hit, no DB read

    // Batch: the session row wins over the stale DB row, others pass through
    h.invoke.mockImplementation(async (cmd: string) =>
      cmd === 'get_batch_watch_progress'
        ? [
            { media_id: 'm1', episode_id: 'e1', progress_seconds: 10 },
            { media_id: 'm1', episode_id: 'e0', progress_seconds: 1440 },
          ]
        : null
    )
    const rows = await getBatchWatchProgress('m1')
    expect(rows.find((r) => r.episode_id === 'e1')?.progress_seconds).toBe(700)
    expect(rows).toHaveLength(2)
  })

  it('off: clears the map and writes through again', async () => {
    await useIncognitoStore.getState().setIncognito(true)
    await saveWatchProgress('m1', 'e1', 1, 700)
    await useIncognitoStore.getState().setIncognito(false)
    expect(useIncognitoStore.getState().watch.size).toBe(0)
    await getWatchProgress('e1')
    expect(calls('get_watch_progress')).toHaveLength(1)
    await saveWatchProgress('m1', 'e1', 1, 800)
    expect(calls('save_watch_progress')).toHaveLength(1)
  })

  it('latch: a save scheduled during incognito never lands after it is off', async () => {
    await useIncognitoStore.getState().setIncognito(true)
    const latch = incognitoLatch()
    await useIncognitoStore.getState().setIncognito(false)
    await saveWatchProgress('m1', 'e1', 1, 900, 1440, true, latch.seen())
    expect(calls('save_watch_progress')).toHaveLength(0)
    latch.stop()

    // A latch armed while off, then on-and-off mid-way, also drops
    const late = incognitoLatch()
    await useIncognitoStore.getState().setIncognito(true)
    await useIncognitoStore.getState().setIncognito(false)
    expect(late.seen()).toBe(true)
    late.stop()
  })

  it('notify: nothing reaches the bell or DB while on', async () => {
    await useIncognitoStore.getState().setIncognito(true)
    notifySuccess('Marked watched', 'EP 1')
    expect(useNotificationStore.getState().notifications).toHaveLength(0)
    expect(calls('create_notification')).toHaveLength(0)
  })

  it('manual mark is blocked with a toast; downloads note shows once', async () => {
    expect(blockedByIncognito()).toBe(false)
    await useIncognitoStore.getState().setIncognito(true)
    expect(blockedByIncognito()).toBe(true)
    expect(h.toast).toHaveBeenCalledTimes(1)

    await startDownload('m1', 'e1', 1, 'u', 'f')
    await startDownload('m1', 'e2', 2, 'u', 'f')
    expect(h.toast).toHaveBeenCalledTimes(2) // one note, not two
    expect(calls('start_download')).toHaveLength(2)
  })
})
