/**
 * BrowseSidebar Component
 *
 * Sticky collapsible sidebar with navigation tabs, year dropdown,
 * type/status filter pills, score slider, and genre checkboxes.
 * Shared between anime and manga browse pages.
 */

import { useState } from 'react'
import {
  BookOpen,
  Calendar,
  ChevronDown,
  PanelLeftClose,
  PanelLeftOpen,
  Star,
  Tag as TagIcon,
} from 'lucide-react'
import type { Tag } from '@/utils/tauri-commands'

export interface BrowseFilters {
  year?: number
  types: string[]
  statuses: string[]
  minScore: number
  genres: Set<number>
  orderBy: string
  sort: string
  nsfw?: boolean
}

export type NavItem = 'browse' | 'season' | 'top-rated' | 'genres'

interface BrowseSidebarProps {
  collapsed: boolean
  onToggle: () => void
  activeNav: NavItem
  onNavChange: (nav: NavItem) => void
  filters: BrowseFilters
  onFiltersChange: (filters: BrowseFilters) => void
  onReset?: () => void
  mediaType: 'anime' | 'manga'
  genres: Tag[]
  genresLoading?: boolean
  yearOptions: number[]
}

const animeTypes = ['TV', 'Movie', 'OVA', 'ONA', 'Special', 'Music']
const mangaTypes = ['Manga', 'Manhwa', 'Manhua', 'One-shot', 'Novel', 'Doujin']
const animeStatuses = ['Airing', 'Complete', 'Upcoming']
const mangaStatuses = ['Publishing', 'Complete', 'Hiatus', 'Discontinued']

export function BrowseSidebar({
  collapsed,
  onToggle,
  activeNav,
  onNavChange,
  filters,
  onFiltersChange,
  onReset,
  mediaType,
  genres,
  genresLoading,
  yearOptions,
}: BrowseSidebarProps) {
  const [genresExpanded, setGenresExpanded] = useState(false)
  const types = mediaType === 'anime' ? animeTypes : mangaTypes
  const statuses = mediaType === 'anime' ? animeStatuses : mangaStatuses

  const navItems: { key: NavItem; label: string }[] = [
    { key: 'browse', label: 'Browse' },
    { key: 'season', label: mediaType === 'anime' ? 'This Season' : 'Publishing' },
    { key: 'top-rated', label: 'Top Rated' },
    { key: 'genres', label: 'By Genre' },
  ]

  const toggleType = (type: string) => {
    const next = filters.types.includes(type)
      ? filters.types.filter((t) => t !== type)
      : [...filters.types, type]
    onFiltersChange({ ...filters, types: next })
  }

  const toggleStatus = (status: string) => {
    const next = filters.statuses.includes(status)
      ? filters.statuses.filter((s) => s !== status)
      : [...filters.statuses, status]
    onFiltersChange({ ...filters, statuses: next })
  }

  const toggleGenre = (id: number) => {
    const next = new Set(filters.genres)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onFiltersChange({ ...filters, genres: next })
  }

  const visibleGenres = genresExpanded ? genres : genres.slice(0, 8)
  const navIcons = { browse: BookOpen, season: Calendar, 'top-rated': Star, genres: TagIcon }
  const label = 'block text-[13px] font-bold text-ink-2 mb-1.5'
  const select =
    'w-full min-h-[40px] px-3 text-sm bg-sheet border border-rule text-ink focus:outline-none focus:border-cobalt'
  const chip = (on: boolean) =>
    `min-h-[32px] px-3 text-[13px] font-semibold border ${
      on ? 'bg-ink text-paper border-ink' : 'border-rule text-ink hover:border-ink'
    }`

  // Zine browse rail (zine-anime.html .side): titled panel, icon nav, labelled filters, square tag chips.
  return (
    <aside
      className={`relative flex-shrink-0 border-r border-rule ${collapsed ? 'w-14' : 'w-[264px]'}`}
      aria-label="Browse filters"
    >
      <div className="sticky top-[var(--nav-height)] max-h-[calc(100vh-var(--nav-height))] overflow-y-auto scrollbar-hide pt-6 pb-8 pr-5">
        <div className="flex items-center justify-between mb-3">
          {!collapsed && <h2 className="font-display text-[22px] font-bold text-ink">Browse</h2>}
          <button
            onClick={onToggle}
            className="w-11 h-11 grid place-items-center text-ink hover:bg-hover"
            aria-label={collapsed ? 'Show filters' : 'Hide filters'}
            aria-expanded={!collapsed}
          >
            {collapsed ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
          </button>
        </div>

        {!collapsed && (
          <>
            <nav className="mb-6 flex flex-col">
              {navItems.map((item) => {
                const Icon = navIcons[item.key]
                const on = activeNav === item.key
                return (
                  <button
                    key={item.key}
                    onClick={() => onNavChange(item.key)}
                    aria-current={on ? 'page' : undefined}
                    className={`flex items-center gap-3 min-h-[40px] px-2.5 text-left text-[15px] ${
                      on
                        ? 'bg-raised text-ink font-bold'
                        : 'text-ink-2 hover:bg-hover hover:text-ink'
                    }`}
                  >
                    <Icon size={18} />
                    {item.label}
                  </button>
                )
              })}
            </nav>

            <div className="space-y-5">
              <div>
                <label className={label} htmlFor="browse-year">
                  Year
                </label>
                <select
                  id="browse-year"
                  value={filters.year || ''}
                  onChange={(e) =>
                    onFiltersChange({
                      ...filters,
                      year: e.target.value ? Number(e.target.value) : undefined,
                    })
                  }
                  className={select}
                >
                  <option value="">Any Year</option>
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>

              <fieldset>
                <legend className={label}>Type</legend>
                <div className="flex flex-wrap gap-1.5">
                  {types.map((type) => (
                    <button
                      key={type}
                      onClick={() => toggleType(type)}
                      aria-pressed={filters.types.includes(type)}
                      className={chip(filters.types.includes(type))}
                    >
                      {type}
                    </button>
                  ))}
                </div>
              </fieldset>

              <fieldset>
                <legend className={label}>Status</legend>
                <div className="flex flex-wrap gap-1.5">
                  {statuses.map((status) => (
                    <button
                      key={status}
                      onClick={() => toggleStatus(status)}
                      aria-pressed={filters.statuses.includes(status)}
                      className={chip(filters.statuses.includes(status))}
                    >
                      {status}
                    </button>
                  ))}
                </div>
              </fieldset>

              <fieldset>
                <legend className={label}>Rating</legend>
                <button
                  onClick={() => onFiltersChange({ ...filters, nsfw: !filters.nsfw })}
                  aria-pressed={!!filters.nsfw}
                  className={chip(!!filters.nsfw)}
                >
                  18+
                </button>
              </fieldset>

              <div>
                <label className={label} htmlFor="browse-score">
                  Min Score <span className="ml-1 font-display text-ink">{filters.minScore}</span>
                </label>
                <input
                  id="browse-score"
                  type="range"
                  min={0}
                  max={10}
                  step={0.5}
                  value={filters.minScore}
                  onChange={(e) =>
                    onFiltersChange({ ...filters, minScore: Number(e.target.value) })
                  }
                  className="w-full accent-[var(--color-cobalt)]"
                />
              </div>

              <fieldset>
                <legend className={label}>Genres</legend>
                {genresLoading ? (
                  <div className="text-[13px] text-ink-3 py-2">Loading genres…</div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {visibleGenres.map((genre) => (
                      <button
                        key={genre.id!}
                        onClick={() => toggleGenre(genre.id!)}
                        aria-pressed={filters.genres.has(genre.id!)}
                        className={chip(filters.genres.has(genre.id!))}
                      >
                        {genre.name}
                      </button>
                    ))}
                    {genres.length > 8 && (
                      <button
                        onClick={() => setGenresExpanded(!genresExpanded)}
                        className="inline-flex min-h-[32px] items-center gap-1 px-1 text-[13px] font-bold text-cobalt"
                      >
                        <ChevronDown size={14} className={genresExpanded ? 'rotate-180' : ''} />
                        {genresExpanded ? 'Show less' : `Show all ${genres.length}`}
                      </button>
                    )}
                  </div>
                )}
              </fieldset>
            </div>

            {onReset && (
              <button
                onClick={onReset}
                className="w-full mt-6 min-h-[40px] px-3 text-sm font-semibold border border-ink text-ink hover:bg-hover"
              >
                Reset Filters
              </button>
            )}
          </>
        )}
      </div>
    </aside>
  )
}
