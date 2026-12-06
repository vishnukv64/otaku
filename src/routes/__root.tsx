import { useEffect, useState } from 'react'
import { createRootRoute, Outlet, useRouter } from '@tanstack/react-router'
import { Toaster } from 'react-hot-toast'
import { AppShell } from '@/components/layout/AppShell'
import { MediaStatusProvider } from '@/contexts/MediaStatusContext'
import { useNotificationEvents } from '@/hooks/useNotificationEvents'
import { useAutoUpdateCheck } from '@/hooks/useAutoUpdateCheck'
import { useDeeplinkListener } from '@/hooks/useDeeplinkListener'
import { useHandoffListener } from '@/hooks/useRemoteControl'
import { useThemeSync } from '@/hooks/useTheme'
import { useSettingsStore } from '@/store/settingsStore'
import { useReaderStore } from '@/store/readerStore'
import { usePlayerStore } from '@/store/playerStore'
import { ReleaseCheckOverlay } from '@/components/notifications/ReleaseCheckOverlay'
import { MiniPlayer } from '@/components/player/MiniPlayer'
import { MigrationScreen } from '@/components/MigrationScreen'
import { OnboardingFlow } from '@/components/onboarding/OnboardingFlow'
import { checkMigrationNeeded } from '@/utils/tauri-commands'
import { OfflineGuard } from '@/components/layout/OfflineGuard'
import { isMobile } from '@/utils/platform'
import { MediaDetailModal } from '@/components/media/MediaDetailModal'
import { MangaDetailModal } from '@/components/media/MangaDetailModal'
import { consumePendingReturn, playedAnimeId, type PendingReturnMedia } from '@/utils/return-media'
import { requestDetailIntent } from '@/components/mobile/detail/intent'

import { NotFound } from '@/components/mobile/NotFound'

function NotFoundPage() {
  return <NotFound />
}

/**
 * Reopens the detail screen a user left for /watch or /read once they come back,
 * whichever page or overlay (Home, Anime, search, Library, ...) had opened it. Leaving the player
 * always reopens that anime on its Episodes tab, also when playback started outside the detail
 * (Continue Watching, History, the mini player, notifications).
 */
function ReturnDetailHost() {
  const router = useRouter()
  const [open, setOpen] = useState<{ type: 'anime' | 'manga'; media: PendingReturnMedia } | null>(
    null
  )

  useEffect(
    () =>
      router.subscribe('onResolved', ({ fromLocation, toLocation }) => {
        // Playing from this root-level modal doesn't unmount it the way a route's own modal
        // would, so close it here or it stays layered over the player.
        if (toLocation.pathname === '/watch' || toLocation.pathname === '/read')
          return setOpen(null)
        const played = playedAnimeId(fromLocation)
        // The detail fetches everything else by id; the title fills in once it loads.
        const anime = consumePendingReturn('anime') ?? (played ? { id: played, title: '' } : null)
        if (anime && anime.id === played) requestDetailIntent({ mediaId: played, fromPlayer: true })
        const manga = anime ? null : consumePendingReturn('manga')
        if (anime || manga) setOpen({ type: anime ? 'anime' : 'manga', media: (anime || manga)! })
      }),
    [router]
  )

  if (!open) return null
  if (open.type === 'manga') {
    return (
      <MangaDetailModal
        manga={open.media}
        extensionId={open.media._returnExtensionId || ''}
        onClose={() => setOpen(null)}
      />
    )
  }
  return (
    <MediaDetailModal
      media={open.media}
      isOpen
      onClose={() => setOpen(null)}
      onMediaChange={(media) => setOpen({ type: 'anime', media })}
    />
  )
}

export const Route = createRootRoute({
  component: RootComponent,
  notFoundComponent: NotFoundPage,
})

function RootComponent() {
  const [migrationNeeded, setMigrationNeeded] = useState<boolean | null>(null)

  // Check for pending data migration on startup
  useEffect(() => {
    checkMigrationNeeded()
      .then(setMigrationNeeded)
      .catch((err) => {
        console.error('Failed to check migration status:', err)
        setMigrationNeeded(false) // Don't block app on check failure
      })
  }, [])

  // Initialize all stores from database on app startup
  const initSettingsFromDatabase = useSettingsStore((state) => state.initFromDatabase)
  const initReaderFromDatabase = useReaderStore((state) => state.initFromDatabase)
  const initPlayerFromDatabase = usePlayerStore((state) => state.initFromDatabase)

  useEffect(() => {
    // Initialize all stores in parallel
    Promise.all([
      initSettingsFromDatabase(),
      initReaderFromDatabase(),
      initPlayerFromDatabase(),
    ]).catch((err) => {
      console.error('Failed to initialize stores from database:', err)
    })
  }, [initSettingsFromDatabase, initReaderFromDatabase, initPlayerFromDatabase])

  // Must be called before any early returns (rules of hooks)
  const settingsInitialized = useSettingsStore((s) => s._initialized)
  const onboardingCompleted = useSettingsStore((s) => s.onboardingCompleted)

  // Initialize notification event listener at root level
  // This ensures notifications are received app-wide
  useNotificationEvents()

  // Check for app updates on launch and periodically
  useAutoUpdateCheck()

  // Listen for backend deeplink events (e.g. from tray icon clicks)
  useDeeplinkListener()

  // A paired phone's "Play on Mac"
  useHandoffListener()

  // <html data-theme> follows Settings > Appearance > Theme
  useThemeSync()

  // Show migration screen while migration is needed (blocks all routes)
  if (migrationNeeded) {
    return <MigrationScreen onComplete={() => setMigrationNeeded(false)} />
  }

  if (migrationNeeded === null || !settingsInitialized) {
    return null
  }

  // Show onboarding for first-time users
  if (!onboardingCompleted) {
    return (
      <OnboardingFlow
        onComplete={() => {
          useSettingsStore.getState().updateSettings({ onboardingCompleted: true })
        }}
      />
    )
  }

  return (
    <MediaStatusProvider>
      <AppShell>
        <OfflineGuard>
          <Outlet />
        </OfflineGuard>
      </AppShell>
      <MiniPlayer />
      <ReturnDetailHost />
      <Toaster
        position={isMobile() ? 'top-center' : 'bottom-right'}
        toastOptions={{
          // Default styling for all toasts
          style: {
            background: 'var(--color-sheet)',
            color: 'var(--color-ink)',
            border: '1px solid var(--color-ink)',
            borderRadius: 'var(--radius-sm)',
            padding: '1rem',
          },
          // Success toasts
          success: {
            iconTheme: {
              primary: 'var(--color-accent-primary)',
              secondary: 'white',
            },
            duration: 3000,
          },
          // Error toasts
          error: {
            iconTheme: {
              primary: 'var(--color-accent-primary)',
              secondary: 'white',
            },
            duration: 4000,
          },
          // Loading toasts
          loading: {
            duration: Infinity,
          },
        }}
      />
      <ReleaseCheckOverlay />
    </MediaStatusProvider>
  )
}
