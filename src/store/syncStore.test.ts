import { describe, expect, it } from 'vitest'
import { withPresence } from './syncStore'
import type { SyncDevice, SyncStatus } from '@/utils/sync-commands'

const dev = (id: string) => ({ id, presence: null }) as unknown as SyncDevice
const status = { devices: [dev('mac'), dev('ipad')] } as unknown as SyncStatus

describe('withPresence', () => {
  it('patches only the sending device', () => {
    const next = withPresence(status, 'mac', { title: 'Frieren', playing: true })!
    expect(next.devices[0].presence).toEqual({ title: 'Frieren', playing: true })
    expect(next.devices[1]).toBe(status.devices[1])
    expect(withPresence(next, 'mac', null)!.devices[0].presence).toBeNull()
  })

  it('leaves the status alone for an unknown device or no status', () => {
    expect(withPresence(status, 'other', { title: 'x' })).toBe(status)
    expect(withPresence(null, 'mac', { title: 'x' })).toBeNull()
  })
})
