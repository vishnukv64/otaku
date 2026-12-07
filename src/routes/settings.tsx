import { createFileRoute } from '@tanstack/react-router'
import { useSettingsStore } from '../store/settingsStore'
import { usePlayerStore, type SubtitleFontFamily } from '../store/playerStore'
import { invoke } from '@tauri-apps/api/core'
import { getVersion, getTauriVersion } from '@tauri-apps/api/app'
import { useEffect, useState } from 'react'
import { notifySuccess, notifyError, resetNativeNotifications } from '@/utils/notify'
import { SettingSection } from '../components/settings/SettingSection'
import { SettingRow } from '../components/settings/SettingRow'
import { SettingToggle } from '../components/settings/SettingToggle'
import { SettingSlider } from '../components/settings/SettingSlider'
import { SettingDropdown } from '../components/settings/SettingDropdown'
import { SettingFileInput } from '../components/settings/SettingFileInput'
import { DangerButton } from '../components/settings/DangerButton'
import { UpdateSection } from '../components/settings/UpdateSection'
import { ExportImportSection } from '../components/settings/ExportImportSection'
import { AutoBackupSection } from '../components/settings/AutoBackupSection'
import { DevicesSection } from '../components/settings/DevicesSection'
import { DeveloperStats } from '@/components/settings/DeveloperStats'
import {
  HardDrive,
  ChevronRight,
  FileText,
  Info,
  Palette,
  Play,
  BookOpen,
  Download,
  Bell,
  Shield,
  HelpCircle,
  Smartphone,
} from 'lucide-react'
import { Link } from '@tanstack/react-router'
import { ChevronLeft } from 'lucide-react'
import { clearCompletedDownloads, clearCompletedChapterDownloads } from '@/utils/tauri-commands'
import { isMobile } from '@/utils/platform'
import { PageHead } from '@/components/you/PageHead'
import { ApiStatusIndicator } from '@/components/layout/ApiStatusIndicator'
import { streamingProviders } from '@/utils/streamingProviders'

type SettingsPage =
  | 'appearance'
  | 'playback'
  | 'reader'
  | 'downloads'
  | 'notifications'
  | 'privacy'
  | 'devices'
  | 'about'

const settingsNavItems: {
  key: SettingsPage
  label: string
  icon: typeof Palette
  sub: string
  group: 'Preferences' | 'Data'
}[] = [
  {
    key: 'appearance',
    label: 'Appearance',
    icon: Palette,
    sub: 'Grid density, home sections',
    group: 'Preferences',
  },
  {
    key: 'playback',
    label: 'Playback',
    icon: Play,
    sub: 'Player defaults, subtitles, provider',
    group: 'Preferences',
  },
  {
    key: 'reader',
    label: 'Reader',
    icon: BookOpen,
    sub: 'Reading mode and behavior',
    group: 'Preferences',
  },
  {
    key: 'downloads',
    label: 'Downloads',
    icon: Download,
    sub: 'Storage and limits',
    group: 'Preferences',
  },
  {
    key: 'notifications',
    label: 'Notifications',
    icon: Bell,
    sub: 'When to notify you',
    group: 'Preferences',
  },
  {
    key: 'privacy',
    label: 'Privacy',
    icon: Shield,
    sub: 'Control your data and privacy settings',
    group: 'Data',
  },
  // Pair & sync switch (both platforms; off by default). The Mac also pairs phones here;
  // the phone pairs from You › Pair with Mac once it is on.
  {
    key: 'devices' as const,
    label: 'Pair & sync',
    icon: Smartphone,
    sub: 'Experimental, off by default',
    group: 'Data' as const,
  },
  {
    key: 'about',
    label: 'About',
    icon: HelpCircle,
    sub: 'App information and credits',
    group: 'Data',
  },
]

export const Route = createFileRoute('/settings')({
  component: SettingsScreen,
})

interface StorageUsage {
  database_size: number
  downloads_size: number
  total_size: number
}

function SettingsScreen() {
  const settings = useSettingsStore()
  const mobile = isMobile()
  const playerSettings = usePlayerStore((state) => state.settings)
  const updatePlayerSettings = usePlayerStore((state) => state.updateSettings)

  const [activePage, setActivePage] = useState<SettingsPage | null>(
    isMobile() ? null : 'appearance'
  )
  const [storageUsage, setStorageUsage] = useState<StorageUsage | null>(null)
  const [appVersion, setAppVersion] = useState<string>('')
  const [tauriVersion, setTauriVersion] = useState<string>('')
  const [autostartEnabled, setAutostartEnabled] = useState(false)
  const [desktopNotifsEnabled, setDesktopNotifsEnabled] = useState(true)

  const loadVersionInfo = async () => {
    try {
      const [version, tauri] = await Promise.all([getVersion(), getTauriVersion()])
      setAppVersion(version)
      setTauriVersion(tauri)
    } catch (error) {
      console.error('Failed to load version info:', error)
    }
  }

  const loadStorageUsage = async () => {
    try {
      const usage = await invoke<StorageUsage>('get_storage_usage')
      setStorageUsage(usage)
    } catch (error) {
      console.error('Failed to load storage usage:', error)
    }
  }

  // Load storage usage and version info on mount
  useEffect(() => {
    // Defer setState calls to avoid synchronous setState in effect body
    const timeoutId = setTimeout(() => {
      loadStorageUsage()
      loadVersionInfo()
      invoke<boolean>('get_autostart_status')
        .then(setAutostartEnabled)
        .catch((e) => console.error('[settings] get_autostart_status failed', e))
      invoke<boolean>('get_desktop_notifications_enabled')
        .then(setDesktopNotifsEnabled)
        .catch((e) => console.error('[settings] get_desktop_notifications_enabled failed', e))
    }, 0)
    return () => clearTimeout(timeoutId)
  }, [])

  const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 B'
    const k = 1024
    const sizes = ['B', 'KB', 'MB', 'GB']
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return `${(bytes / Math.pow(k, i)).toFixed(2)} ${sizes[i]}`
  }

  const handleClearWatchHistory = async () => {
    try {
      await invoke('clear_all_watch_history')
      notifySuccess('History Cleared', 'Watch history has been cleared')
      loadStorageUsage()
    } catch (error) {
      notifyError('Clear Failed', `Failed to clear watch history: ${error}`)
    }
  }

  const handleClearLibrary = async () => {
    try {
      await invoke('clear_library')
      notifySuccess('Library Cleared', 'Library has been cleared')
      loadStorageUsage()
    } catch (error) {
      notifyError('Clear Failed', `Failed to clear library: ${error}`)
    }
  }

  const handleClearAllData = async () => {
    try {
      await invoke('clear_all_data')
      notifySuccess('Data Cleared', 'All data has been cleared')
      loadStorageUsage()
    } catch (error) {
      notifyError('Clear Failed', `Failed to clear data: ${error}`)
    }
  }

  const handleResetSettings = () => {
    settings.resetToDefaults()
    updatePlayerSettings({ playbackSpeed: 1.0 })
    notifySuccess('Settings Reset', 'Settings have been reset to defaults')
  }

  const handleAutostartToggle = async (next: boolean) => {
    const previous = autostartEnabled
    setAutostartEnabled(next)
    try {
      await invoke('set_autostart', { enabled: next })
    } catch (e) {
      console.error('[settings] set_autostart failed', e)
      setAutostartEnabled(previous)
      notifyError('Autostart Error', `Failed to update launch at login: ${e}`)
    }
  }

  const handleDesktopNotifsToggle = async (next: boolean) => {
    const previous = desktopNotifsEnabled
    setDesktopNotifsEnabled(next)
    try {
      await invoke('set_desktop_notifications_enabled', { enabled: next })
      resetNativeNotifications()
    } catch (e) {
      console.error('[settings] set_desktop_notifications_enabled failed', e)
      setDesktopNotifsEnabled(previous)
      notifyError('Notifications Error', `Failed to update desktop notifications: ${e}`)
    }
  }

  const handleClearDownloads = async () => {
    try {
      await Promise.all([clearCompletedDownloads(), clearCompletedChapterDownloads()])
      notifySuccess('Downloads Cleared', 'Downloaded files have been removed')
      loadStorageUsage()
    } catch (error) {
      notifyError('Clear Failed', `Failed to clear downloads: ${error}`)
    }
  }

  return (
    <div className={mobile ? '' : 'mx-auto max-w-4k px-6 pb-16 lg:px-14'}>
      {!mobile && <PageHead title="Settings" dek="Appearance, playback, reader, privacy" />}
      <div className={mobile ? '' : 'flex items-start gap-10'}>
        {/* Settings Sidebar Navigation */}
        {!mobile && (
          <nav
            aria-label="Settings sections"
            className="sticky top-[calc(var(--nav-height)+16px)] w-[220px] shrink-0"
          >
            {(['Preferences', 'Data'] as const).map((group) => (
              <div key={group} className="mb-5">
                <p className="mb-1.5 font-display text-[15px] text-ink-3 italic">{group}</p>
                {settingsNavItems
                  .filter((i) => i.group === group)
                  .map((item) => {
                    const Icon = item.icon
                    return (
                      <button
                        key={item.key}
                        type="button"
                        aria-current={activePage === item.key ? 'page' : undefined}
                        onClick={() => setActivePage(item.key)}
                        className={`flex min-h-[42px] w-full items-center gap-3 border-l-2 px-3 text-left text-[15px] font-semibold ${
                          activePage === item.key
                            ? 'border-cobalt bg-raised text-ink'
                            : 'border-transparent text-ink-2 hover:bg-hover hover:text-ink'
                        }`}
                      >
                        <Icon size={17} className="shrink-0" aria-hidden="true" />
                        {item.label}
                      </button>
                    )
                  })}
              </div>
            ))}
          </nav>
        )}

        {/* Settings Content */}
        <main
          className={mobile ? 'min-w-0 flex-1 px-4 pt-2 pb-24' : 'min-w-0 max-w-[680px] flex-1'}
        >
          {/* Phone: master list of sections; each pushes its page */}
          {mobile && activePage === null && (
            <div>
              {(['Preferences', 'Data'] as const).map((group) => (
                <section key={group} className="mb-5">
                  <h3 className="px-1 pb-1.5 font-display text-[15px] italic text-ink-3">
                    {group}
                  </h3>
                  <div className="border-y border-rule [&>*+*]:border-t [&>*+*]:border-rule">
                    {settingsNavItems
                      .filter((i) => i.group === group)
                      .map((item) => {
                        const Icon = item.icon
                        return (
                          <button
                            key={item.key}
                            onClick={() => setActivePage(item.key)}
                            className="flex min-h-[56px] w-full items-center gap-3 px-1 py-2 text-left active:bg-hover"
                          >
                            <Icon size={20} className="shrink-0 text-ink" aria-hidden="true" />
                            <span className="min-w-0 flex-1">
                              <span className="block text-[15px] font-semibold text-ink">
                                {item.label}
                              </span>
                              <span className="block truncate text-xs text-ink-3">{item.sub}</span>
                            </span>
                            <ChevronRight
                              size={18}
                              className="shrink-0 text-ink-3"
                              aria-hidden="true"
                            />
                          </button>
                        )
                      })}
                  </div>
                </section>
              ))}
            </div>
          )}
          {mobile && activePage !== null && (
            <button
              onClick={() => setActivePage(null)}
              className="-ml-2 mb-2 flex min-h-[44px] items-center gap-1 px-2 text-[15px] text-cobalt"
            >
              <ChevronLeft size={20} aria-hidden="true" />
              Settings
            </button>
          )}

          {/* Appearance Page */}
          {activePage === 'appearance' && (
            <div>
              <SubHead title="Appearance" dek="Customize how Otaku looks and feels" />

              <SettingSection title="General" description="App-wide preferences">
                <SettingRow label="Theme" description="The player and reader always stay dark">
                  <SettingDropdown
                    title="Theme"
                    value={settings.theme}
                    options={[
                      { value: 'light', label: 'Light' },
                      { value: 'night', label: 'Night' },
                      { value: 'system', label: 'System' },
                    ]}
                    onChange={(value) =>
                      settings.updateSettings({ theme: value as 'light' | 'night' | 'system' })
                    }
                  />
                </SettingRow>
                <SettingRow
                  label="NSFW Content Filter"
                  description="Hide adult content in search and library"
                >
                  <SettingToggle
                    value={settings.nsfwFilter}
                    onChange={(value) => settings.updateSettings({ nsfwFilter: value })}
                  />
                </SettingRow>
                <SettingRow
                  label="Show Continue Watching"
                  description="Display continue watching section on home page"
                >
                  <SettingToggle
                    value={settings.showContinueWatching}
                    onChange={(value) => settings.updateSettings({ showContinueWatching: value })}
                  />
                </SettingRow>
              </SettingSection>

              <SettingSection title="Grid & Layout" description="Card and grid display options">
                <SettingRow label="Grid Density" description="Spacing and size of media cards">
                  <SettingDropdown
                    title="Grid Density"
                    value={settings.gridDensity}
                    options={[
                      { value: 'compact', label: 'Compact' },
                      { value: 'comfortable', label: 'Comfortable' },
                      { value: 'spacious', label: 'Spacious' },
                    ]}
                    onChange={(value) =>
                      settings.updateSettings({
                        gridDensity: value as 'compact' | 'comfortable' | 'spacious',
                      })
                    }
                  />
                </SettingRow>
              </SettingSection>
            </div>
          )}

          {/* Playback Page */}
          {activePage === 'playback' && (
            <div>
              <SubHead title="Playback" dek="Control how videos are played" />

              <SettingSection title="Player" description="Video playback preferences">
                <SettingRow
                  label="Auto-play Next Episode"
                  description="Automatically play the next episode when current one finishes"
                >
                  <SettingToggle
                    value={playerSettings.autoPlayNext}
                    onChange={(value) => updatePlayerSettings({ autoPlayNext: value })}
                  />
                </SettingRow>
                <SettingRow label="Default Volume" description="Starting volume for new videos">
                  <SettingSlider
                    value={settings.defaultVolume * 100}
                    min={0}
                    max={100}
                    step={5}
                    onChange={(value) => settings.updateSettings({ defaultVolume: value / 100 })}
                    formatValue={(v) => `${Math.round(v)}%`}
                  />
                </SettingRow>
                <SettingRow
                  label="Default Playback Speed"
                  description="Preferred playback speed for new and ongoing videos"
                >
                  <SettingSlider
                    value={settings.defaultPlaybackSpeed}
                    min={0.5}
                    max={2}
                    step={0.25}
                    onChange={(value) => {
                      settings.updateSettings({ defaultPlaybackSpeed: value })
                      updatePlayerSettings({ playbackSpeed: value })
                    }}
                    formatValue={(v) => `${v.toFixed(v % 1 === 0 ? 1 : 2)}x`}
                  />
                </SettingRow>
                <SettingRow
                  label="Mark as Watched Threshold"
                  description="Mark episode as completed when this percentage is reached"
                >
                  <SettingSlider
                    value={settings.markWatchedThreshold}
                    min={50}
                    max={100}
                    step={5}
                    onChange={(value) => settings.updateSettings({ markWatchedThreshold: value })}
                    formatValue={(v) => `${v}%`}
                  />
                </SettingRow>
                <SettingRow label="Subtitle Size" description="Scale subtitles in the video player">
                  <SettingSlider
                    value={playerSettings.subtitleFontScale ?? 100}
                    min={75}
                    max={200}
                    step={5}
                    onChange={(value) => updatePlayerSettings({ subtitleFontScale: value })}
                    formatValue={(v) => `${Math.round(v)}%`}
                  />
                </SettingRow>
                <SettingRow
                  label="Subtitle Font"
                  description="Choose the font used for player subtitles"
                >
                  <SettingDropdown
                    title="Subtitle Font"
                    value={playerSettings.subtitleFontFamily ?? 'system'}
                    options={[
                      { value: 'system', label: 'System' },
                      { value: 'inter', label: 'Inter' },
                      { value: 'display', label: 'Space Grotesk' },
                      { value: 'mono', label: 'JetBrains Mono' },
                      { value: 'serif', label: 'Serif' },
                    ]}
                    onChange={(value) =>
                      updatePlayerSettings({
                        subtitleFontFamily: value as SubtitleFontFamily,
                      })
                    }
                  />
                </SettingRow>
                <SettingRow
                  label="Streaming Provider"
                  description="Use only the selected provider for playback"
                >
                  <SettingDropdown
                    title="Streaming Provider"
                    value={settings.streamingProvider}
                    options={streamingProviders(settings.extendedCatalog)}
                    onChange={(value) =>
                      settings.updateSettings({
                        streamingProvider: value as typeof settings.streamingProvider,
                      })
                    }
                  />
                </SettingRow>
                <SettingRow
                  label="Extended catalog"
                  description="Adds hstream.moe for titles the regular providers don't carry"
                >
                  {settings.extendedCatalog ? (
                    <SettingToggle
                      value
                      onChange={() => settings.updateSettings({ extendedCatalog: false })}
                    />
                  ) : (
                    <DangerButton
                      onClick={() => settings.updateSettings({ extendedCatalog: true })}
                      label="Enable"
                      confirmMessage="The extended catalog is intended for viewers of legal age. Confirm this applies to you and that viewing it is legal where you live."
                    />
                  )}
                </SettingRow>
                <SettingRow
                  label="Anikoto API Base URL"
                  description="Deploy the Anikoto API and paste its base URL"
                >
                  <input
                    type="url"
                    value={settings.anikotoApiBaseUrl}
                    onChange={(event) =>
                      settings.updateSettings({ anikotoApiBaseUrl: event.target.value })
                    }
                    className="w-[240px] max-sm:w-full min-h-[44px] border border-rule bg-sheet px-3 text-sm text-ink outline-none focus:border-cobalt"
                    placeholder="https://your-app.vercel.app/api"
                  />
                </SettingRow>
                <SettingRow
                  label="Anikoto Site Domain"
                  description="Source site domain used by compatible Anikoto API deployments"
                >
                  <input
                    type="url"
                    value={settings.anikotoSiteBaseUrl}
                    onChange={(event) =>
                      settings.updateSettings({ anikotoSiteBaseUrl: event.target.value })
                    }
                    className="w-[240px] min-h-[44px] border border-rule bg-sheet px-3 text-sm text-ink outline-none focus:border-cobalt"
                    placeholder="https://anikoto.cz"
                  />
                </SettingRow>
                <SettingRow
                  label="Yotochan Domain"
                  description="Video-domain hint used by compatible Anikoto API deployments"
                >
                  <input
                    type="url"
                    value={settings.anikotoYotochanBaseUrl}
                    onChange={(event) =>
                      settings.updateSettings({ anikotoYotochanBaseUrl: event.target.value })
                    }
                    className="w-[240px] min-h-[44px] border border-rule bg-sheet px-3 text-sm text-ink outline-none focus:border-cobalt"
                    placeholder="https://yotuchan.com"
                  />
                </SettingRow>
              </SettingSection>
            </div>
          )}

          {/* Reader Page */}
          {activePage === 'reader' && (
            <div>
              <SubHead title="Reader" dek="Manga and light novel reading preferences" />

              <SettingSection
                title="Reading Mode"
                description="Default reading direction and page layout"
              >
                <SettingRow
                  label="Default Reading Direction"
                  description="Direction for page navigation"
                >
                  <SettingDropdown
                    title="Default Reading Direction"
                    value="vertical"
                    options={[
                      { value: 'vertical', label: 'Vertical' },
                      { value: 'horizontal', label: 'Horizontal' },
                      { value: 'double', label: 'Double Page' },
                    ]}
                    onChange={() => {}}
                  />
                </SettingRow>
                <SettingRow label="Page Fit" description="How pages fit within the viewport">
                  <SettingDropdown
                    title="Page Fit"
                    value="width"
                    options={[
                      { value: 'width', label: 'Width' },
                      { value: 'height', label: 'Height' },
                      { value: 'original', label: 'Original' },
                    ]}
                    onChange={() => {}}
                  />
                </SettingRow>
              </SettingSection>

              <SettingSection title="Behavior" description="Reading behavior and progress">
                <SettingRow
                  label="Tap to Navigate"
                  description="Tap left/right sides of screen to turn pages"
                >
                  <SettingToggle value={true} onChange={() => {}} />
                </SettingRow>
                <SettingRow
                  label="Auto-advance Chapter"
                  description="Automatically go to next chapter when finished"
                >
                  <SettingToggle value={false} onChange={() => {}} />
                </SettingRow>
              </SettingSection>
            </div>
          )}

          {/* Downloads Page */}
          {activePage === 'downloads' && (
            <div>
              <SubHead title="Downloads" dek="Configure download behavior and storage" />

              <SettingSection title="Downloads" description="Download settings">
                {!isMobile() && (
                  <SettingRow
                    label="Download Location"
                    description="Custom folder for downloaded episodes"
                  >
                    <SettingFileInput
                      value={settings.downloadLocation}
                      onChange={(value) => settings.updateSettings({ downloadLocation: value })}
                    />
                  </SettingRow>
                )}
                <SettingRow
                  label="Max Concurrent Downloads"
                  description="Maximum number of simultaneous downloads"
                >
                  <SettingSlider
                    value={settings.maxConcurrentDownloads}
                    min={1}
                    max={10}
                    step={1}
                    onChange={(value) => settings.updateSettings({ maxConcurrentDownloads: value })}
                    formatValue={(v) => String(v)}
                  />
                </SettingRow>
                <SettingRow
                  label="Auto-delete Watched Episodes"
                  description="Automatically delete episodes after marking as watched"
                >
                  <SettingToggle
                    value={settings.autoDeleteWatched}
                    onChange={(value) => settings.updateSettings({ autoDeleteWatched: value })}
                  />
                </SettingRow>
                {storageUsage && (
                  <SettingRow
                    label="Storage Used"
                    description="Total space used by app data and downloads"
                  >
                    <div className="flex items-center gap-2 text-ink-2">
                      <HardDrive size={16} />
                      <span className="font-mono text-sm">
                        {formatBytes(storageUsage.total_size)}
                      </span>
                    </div>
                  </SettingRow>
                )}
                {mobile && (
                  <SettingRow
                    label="Clear Downloads"
                    description="Remove completed downloads from this device"
                  >
                    <DangerButton
                      onClick={handleClearDownloads}
                      label="Clear Downloads"
                      confirmMessage="This deletes all completed downloads from this device. Continue?"
                    />
                  </SettingRow>
                )}
              </SettingSection>

              {/* Export & Import */}
              {!isMobile() && <ExportImportSection />}
              {!isMobile() && <AutoBackupSection />}
            </div>
          )}

          {/* Notifications Page */}
          {activePage === 'notifications' && (
            <div>
              <SubHead title="Notifications" dek="Manage notification preferences" />

              <SettingSection title="App" description="App launch and background behavior">
                <SettingRow
                  label="Launch Otaku at login"
                  description="Otaku starts in the background when you log in, with the menu-bar icon ready."
                >
                  <SettingToggle value={autostartEnabled} onChange={handleAutostartToggle} />
                </SettingRow>
              </SettingSection>

              <SettingSection
                title="Push Notifications"
                description="When to receive notifications"
              >
                <SettingRow
                  label="Desktop notifications"
                  description="Show OS notification banners when the window is hidden or in the background."
                >
                  <SettingToggle
                    value={desktopNotifsEnabled}
                    onChange={handleDesktopNotifsToggle}
                  />
                </SettingRow>
                <SettingRow
                  label="New Episodes"
                  description="Get notified when new episodes of tracked anime air"
                >
                  <SettingToggle value={true} onChange={() => {}} />
                </SettingRow>
                <SettingRow
                  label="New Chapters"
                  description="Get notified when new manga chapters are released"
                >
                  <SettingToggle value={true} onChange={() => {}} />
                </SettingRow>
                <SettingRow label="Download Complete" description="Notify when a download finishes">
                  <SettingToggle value={true} onChange={() => {}} />
                </SettingRow>
              </SettingSection>
            </div>
          )}

          {/* Privacy Page */}
          {activePage === 'privacy' && (
            <div>
              <SubHead title="Privacy" dek="Control your data and privacy settings" />

              <SettingSection
                title="Data & Privacy"
                description="Manage your data and reset settings"
              >
                <SettingRow
                  label="Clear Watch History"
                  description="Remove all watch progress and continue watching data"
                >
                  <DangerButton
                    onClick={handleClearWatchHistory}
                    label="Clear History"
                    confirmMessage="This will remove all watch progress. Continue?"
                  />
                </SettingRow>
                <SettingRow
                  label="Clear Library"
                  description="Remove all saved anime from your library"
                >
                  <DangerButton
                    onClick={handleClearLibrary}
                    label="Clear Library"
                    confirmMessage="This will remove all saved anime from your library. Continue?"
                  />
                </SettingRow>
                <SettingRow
                  label="Clear All Data"
                  description="Delete everything including history and library"
                >
                  <DangerButton
                    onClick={handleClearAllData}
                    label="Clear All Data"
                    confirmMessage="This will delete everything including history, library, and downloads metadata. Downloaded files will NOT be deleted. This cannot be undone. Continue?"
                  />
                </SettingRow>
                <SettingRow
                  label="Reset Settings"
                  description="Restore all settings to default values"
                >
                  <DangerButton
                    onClick={handleResetSettings}
                    label="Reset to Defaults"
                    confirmMessage="This will reset all your settings to their default values. Your data and library will not be affected. Continue?"
                  />
                </SettingRow>
              </SettingSection>

              {/* Developer Section — full tools on desktop; logs link only on phone */}
              {
                <SettingSection title="Developer" description="Debugging and diagnostic tools">
                  {!mobile && <DeveloperStats />}
                  <SettingRow
                    label="Application Logs"
                    description="View error logs and debug information"
                  >
                    <Link
                      to="/logs"
                      className="inline-flex min-h-[44px] items-center gap-2 border border-rule-strong px-4 font-semibold text-ink hover:bg-hover"
                    >
                      <FileText size={16} />
                      View Logs
                      <ChevronRight size={16} className="text-ink-3" />
                    </Link>
                  </SettingRow>
                </SettingSection>
              }

              {/* Updates Section (desktop only) */}
              {!isMobile() && <UpdateSection />}
            </div>
          )}

          {/* Pair & sync: opt-in switch, optional relay; Mac also pairs, approves, revokes */}
          {activePage === 'devices' && (
            <div>
              <SubHead
                title="Pair & sync"
                dek="Sync watch and reading progress between your Mac and iPhone"
              />
              <DevicesSection />
            </div>
          )}

          {/* About Page */}
          {activePage === 'about' && (
            <div>
              <SubHead title="About" dek="App information and credits" />

              <SettingSection title="Version" description="Application information">
                <SettingRow label="App Version" description="Current application version">
                  <div className="flex items-center gap-2 text-ink-2">
                    <Info size={16} />
                    <span className="font-mono text-sm">
                      {appVersion ? `v${appVersion}` : 'Loading...'}
                    </span>
                  </div>
                </SettingRow>
                <SettingRow label="Tauri Version" description="Underlying Tauri framework version">
                  <span className="font-mono text-sm text-ink-2">
                    {tauriVersion ? `v${tauriVersion}` : 'Loading...'}
                  </span>
                </SettingRow>
              </SettingSection>

              <SettingSection title="System Status" description="API connectivity and health">
                <div className="px-1 py-2">
                  <ApiStatusIndicator inline />
                </div>
              </SettingSection>
            </div>
          )}
        </main>
      </div>
    </div>
  )
}

function SubHead({ title, dek }: { title: string; dek: string }) {
  return (
    <div className="mb-2 border-b-2 border-rule-strong pb-2.5 max-sm:px-1">
      <h2 className="font-display text-[30px] leading-tight font-bold text-ink md:text-[40px]">
        {title}
      </h2>
      <p className="font-display text-base text-ink-2 italic">{dek}</p>
    </div>
  )
}
