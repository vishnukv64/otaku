import { ArrowUpDown } from 'lucide-react'
/**
 * BrowseHeader Component
 *
 * Page header with title, result count, sort dropdown.
 */

interface BrowseHeaderProps {
  title: string
  resultCount?: number
  sortBy: string
  onSortChange: (sort: string) => void
}

const sortOptions = [
  { value: 'popularity', label: 'Popularity' },
  { value: 'score', label: 'Score' },
  { value: 'title', label: 'Title' },
  { value: 'start_date', label: 'Newest' },
  { value: 'episodes', label: 'Episodes' },
]

export function BrowseHeader({ title, resultCount, sortBy, onSortChange }: BrowseHeaderProps) {
  return (
    <div className="flex items-start justify-between gap-3 flex-wrap">
      <div>
        <h1 className="font-display font-bold text-ink text-[34px] leading-tight tracking-[-0.01em]">
          {title}
        </h1>
        {resultCount != null && resultCount > 0 && (
          <p className="text-[13px] text-ink-3 mt-1">
            Showing {resultCount.toLocaleString()} results
          </p>
        )}
      </div>

      <label className="relative inline-flex items-center gap-2 min-h-[40px] px-3 border border-ink text-sm font-bold text-ink">
        <ArrowUpDown size={16} aria-hidden="true" />
        <span className="sr-only">Sort by</span>
        <select
          value={sortBy}
          onChange={(e) => onSortChange(e.target.value)}
          className="appearance-none bg-transparent pr-1 font-bold focus:outline-none cursor-pointer"
        >
          {sortOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
