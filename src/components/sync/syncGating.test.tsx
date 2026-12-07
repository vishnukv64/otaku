import type { ReactNode } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { useSyncStore } from '@/store/syncStore'
import { PlayingOnMacBar } from './PlayingOnMacBar'
import { Route as PairRoute } from '@/routes/pair'
import { Route as YouRoute } from '@/routes/you'
import { validRelayUrl } from '@/utils/sync-commands'

// Pair & sync is opt-in: with the switch off, no Pair entry, no remote, no "Playing on Mac".
const state = vi.hoisted(() => ({ enabled: false }))

const mac = {
  id: 'mac-1',
  name: 'Studio Mac',
  platform: 'macos',
  role: 'mac',
  connected: true,
  queued: 0,
  lastSynced: null,
  pairedAt: '2026-12-01 00:00:00',
  itemsIn: 0,
  itemsOut: 0,
  progress: true,
  library: true,
  reading: true,
  lan: '192.168.1.5:47913',
  via: 'lan',
  presence: { title: 'Frieren', playing: true, episodeNumber: 3 },
}

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'sync_enabled') return state.enabled
    if (cmd === 'sync_status') {
      if (!state.enabled) throw new Error('Pair & sync is off')
      return {
        deviceId: 'phone-1',
        deviceName: 'iPhone',
        state: 'synced',
        queued: 0,
        error: null,
        devices: [mac],
        conflicts: { unseen: 0, byDevice: [] },
        relay: { url: '', signedIn: false, email: null, expiresAt: null },
        lan: null,
      }
    }
    return null
  }),
}))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }))
vi.mock('@tauri-apps/api/app', () => ({ getVersion: vi.fn(async () => '1.0.0') }))
vi.mock('@/utils/platform', async (orig) => ({
  ...(await orig<typeof import('@/utils/platform')>()),
  isMobile: () => true,
}))

function inRouter(ui: ReactNode) {
  const root = createRootRoute({ component: () => <>{ui}</> })
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  return render(<RouterProvider router={router} />)
}

const PairPage = PairRoute.options.component!
const YouPage = YouRoute.options.component!

describe('validRelayUrl', () => {
  it('accepts empty (LAN only) and ws(s):// URLs, trimmed; rejects the rest', () => {
    expect(validRelayUrl('  ')).toBe('')
    expect(validRelayUrl(' wss://relay.example.com ')).toBe('wss://relay.example.com')
    expect(validRelayUrl('ws://10.0.0.2:8080')).toBe('ws://10.0.0.2:8080')
    expect(validRelayUrl('https://relay.example.com')).toBeNull()
    expect(validRelayUrl('wss://')).toBeNull()
    expect(validRelayUrl('relay.example.com')).toBeNull()
  })
})

describe('Pair & sync gating', () => {
  beforeEach(() => {
    useSyncStore.setState({ enabled: null, status: null, error: null })
  })

  describe('off (the default)', () => {
    beforeEach(() => {
      state.enabled = false
    })

    it('hides Playing on Mac', async () => {
      const { container } = inRouter(<PlayingOnMacBar />)
      await waitFor(() => expect(useSyncStore.getState().enabled).toBe(false))
      expect(container).toBeEmptyDOMElement()
    })

    it('shows no Pair entry in You', async () => {
      inRouter(<YouPage />)
      await waitFor(() => expect(useSyncStore.getState().enabled).toBe(false))
      expect(screen.queryByText('Pair with Mac')).not.toBeInTheDocument()
      expect(screen.queryByRole('navigation', { name: 'Sync' })).not.toBeInTheDocument()
    })

    it('Pair route only points at the switch: no pairing, no remote', async () => {
      inRouter(<PairPage />)
      expect(await screen.findByText('Pair & sync is off')).toBeInTheDocument()
      expect(screen.queryByText(/Scan/i)).not.toBeInTheDocument()
      expect(screen.queryByLabelText(/Open remote/i)).not.toBeInTheDocument()
    })
  })

  describe('on', () => {
    beforeEach(() => {
      state.enabled = true
    })

    it('shows Playing on Mac with the remote entry', async () => {
      inRouter(<PlayingOnMacBar />)
      expect(await screen.findByLabelText('Open remote: Frieren on Studio Mac')).toBeInTheDocument()
    })

    it('shows the Pair entry in You', async () => {
      inRouter(<YouPage />)
      expect(await screen.findByRole('navigation', { name: 'Sync' })).toBeInTheDocument()
    })
  })
})
