import { Link, useRouterState, useRouter, useNavigate } from '@tanstack/react-router'
import { Search, Settings, Download, ChevronLeft, ChevronRight, Bell } from 'lucide-react'
import { useEffect, useState, useRef } from 'react'
import { useDownloadStatus } from '@/hooks/useDownloadStatus'
import { DownloadManager } from '@/components/player/DownloadManager'
import { NotificationCenter } from '@/components/notifications'
import { isReleaseSummaryNotification } from '@/components/notifications/ReleaseRadarGroupCard'
import { useNotificationStore } from '@/store/notificationStore'
import { Lockup } from '@/components/ui/Logo'
import { IncognitoSwitch } from '@/components/ui/IncognitoSwitch'
import { isMobile } from '@/utils/platform'
import { getCurrentAnimeSeason } from '@/utils/mediaHelpers'

const navItems = [
  { name: 'Home', path: '/' },
  { name: 'Anime', path: '/anime' },
  { name: 'Manga', path: '/manga' },
  { name: 'Schedule', path: '/schedule' },
  { name: 'Library', path: '/library' },
  { name: 'History', path: '/history' },
  { name: 'Stats', path: '/stats' },
]

/** "Friday 4 December · Fall 2026 season", the masthead dateline. */
function dateline(d = new Date()): string {
  const day = d
    .toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
    .replace(',', '')
  const { season, year } = getCurrentAnimeSeason(d)
  return `${day} · ${season} ${year} season`
}

const toolButton =
  'relative inline-flex h-11 w-11 items-center justify-center text-ink hover:bg-hover transition-colors'

const badge =
  'absolute top-1 right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-flag text-white text-[10px] font-bold leading-[18px] text-center'

interface TopNavProps {
  onSearchClick?: () => void
}

// Desktop chrome (mock: zine-home.html): a masthead that scrolls away (dateline, lockup, tools)
// and a sticky section bar (history arrows + sections, active one underlined in the accent).
export function TopNav({ onSearchClick }: TopNavProps) {
  const [downloadManagerOpen, setDownloadManagerOpen] = useState(false)
  const [canGoBack, setCanGoBack] = useState(false)
  const [canGoForward, setCanGoForward] = useState(false)
  const routerState = useRouterState()
  const router = useRouter()
  const navigate = useNavigate()
  const currentPath = routerState.location.pathname
  const { activeCount } = useDownloadStatus()
  const mobile = isMobile()
  const unreadNotificationCount = useNotificationStore(
    (s) =>
      s.notifications.filter((n) => !n.read && !n.dismissed && !isReleaseSummaryNotification(n))
        .length
  )

  // Track navigation position using refs
  const navigationPosition = useRef(0)
  const maxNavigationPosition = useRef(0)
  const isBackForwardNavigation = useRef(false)

  // Track when currentPath changes (captures all navigation)
  const previousPath = useRef(currentPath)
  useEffect(() => {
    if (previousPath.current !== currentPath) {
      if (!isBackForwardNavigation.current) {
        // New forward navigation (Link click, etc.)
        navigationPosition.current++
        maxNavigationPosition.current = navigationPosition.current
      }
      // Reset the flag
      isBackForwardNavigation.current = false

      // Update button states
      setCanGoBack(navigationPosition.current > 0)
      setCanGoForward(navigationPosition.current < maxNavigationPosition.current)

      previousPath.current = currentPath
    }
  }, [currentPath])

  // Handle back navigation using router's built-in method
  const handleBack = () => {
    if (navigationPosition.current > 0) {
      navigationPosition.current--
      isBackForwardNavigation.current = true
      router.history.back()
    }
  }

  // Handle forward navigation using router's built-in method
  const handleForward = () => {
    if (navigationPosition.current < maxNavigationPosition.current) {
      navigationPosition.current++
      isBackForwardNavigation.current = true
      router.history.forward()
    }
  }

  // Mobile: navigate to route pages. Desktop: open modals/dropdowns.
  const handleDownloadClick = () => {
    if (mobile) {
      navigate({ to: '/downloads' })
    } else {
      setDownloadManagerOpen(true)
    }
  }

  const arrow = (enabled: boolean) =>
    `inline-flex h-11 w-11 items-center justify-center transition-colors ${
      enabled ? 'text-ink hover:bg-hover' : 'text-ink-3 opacity-50 cursor-not-allowed'
    }`

  return (
    <>
      {/* Masthead */}
      <header className="grid grid-cols-[auto_1fr] items-center gap-4 border-b border-rule bg-paper px-6 pt-3.5 pb-2.5 min-[1100px]:grid-cols-[1fr_auto_1fr] min-[1100px]:px-14">
        <p className="hidden font-display text-[15px] italic text-ink-2 min-[1100px]:block">
          {dateline()}
        </p>
        <Link
          to="/"
          aria-label="Otaku home"
          className="flex min-h-11 items-center text-[30px] min-[1100px]:justify-self-center min-[1100px]:text-[40px]"
        >
          <Lockup />
        </Link>
        <div className="flex items-center justify-self-end gap-0.5">
          <button
            type="button"
            onClick={onSearchClick}
            className="mr-1.5 flex min-h-11 w-40 items-center gap-2 border-b border-ink px-1 text-[15px] text-ink-3 hover:text-ink lg:w-60"
            aria-label="Search (Cmd+K)"
            title="Search (Cmd+K)"
          >
            <Search size={18} aria-hidden="true" />
            Search
            <kbd className="ml-auto font-sans text-[11px] text-ink-3">⌘K</kbd>
          </button>

          {mobile ? (
            <button
              type="button"
              onClick={() => navigate({ to: '/notifications' })}
              className={toolButton}
              aria-label="Notifications"
            >
              <Bell size={20} />
              {unreadNotificationCount > 0 && (
                <span className={badge}>
                  {unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}
                </span>
              )}
            </button>
          ) : (
            <NotificationCenter />
          )}

          <button
            type="button"
            onClick={handleDownloadClick}
            className={toolButton}
            aria-label="Downloads"
          >
            <Download size={20} />
            {activeCount > 0 && <span className={badge}>{activeCount}</span>}
          </button>

          <Link to="/settings" className={toolButton} aria-label="Settings">
            <Settings size={20} />
          </Link>

          <IncognitoSwitch className="ml-1.5" />
        </div>
      </header>

      {/* Section bar: the sticky part (height = --nav-height, which sticky page sidebars offset by) */}
      <nav
        aria-label="Sections"
        className="sticky top-0 z-[100] flex h-[var(--nav-height)] items-stretch border-b-2 border-rule-strong bg-paper px-6 min-[1100px]:px-11"
      >
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            onClick={handleBack}
            disabled={!canGoBack}
            className={arrow(canGoBack)}
            aria-label="Go back"
            title="Go back"
          >
            <ChevronLeft size={20} />
          </button>
          <button
            type="button"
            onClick={handleForward}
            disabled={!canGoForward}
            className={arrow(canGoForward)}
            aria-label="Go forward"
            title="Go forward"
          >
            <ChevronRight size={20} />
          </button>
        </div>
        <div className="scrollbar-hide flex flex-1 items-stretch justify-start gap-0.5 overflow-x-auto min-[1100px]:justify-center min-[1100px]:pr-[88px]">
          {navItems.map((item) => {
            const active = currentPath === item.path
            return (
              <Link
                key={item.path}
                to={item.path}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex shrink-0 items-center px-3.5 text-[15px] transition-colors ${
                  active
                    ? 'font-bold text-ink shadow-[inset_0_-3px_0_var(--color-cobalt)]'
                    : 'text-ink-2 hover:text-ink'
                }`}
              >
                {item.name}
              </Link>
            )
          })}
        </div>
      </nav>

      {/* Download Manager Modal (desktop only) — rendered outside nav to escape its stacking context */}
      {!mobile && (
        <DownloadManager
          isOpen={downloadManagerOpen}
          onClose={() => setDownloadManagerOpen(false)}
        />
      )}
    </>
  )
}
