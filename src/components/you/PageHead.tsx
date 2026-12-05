/**
 * Zine page masthead for the You-group pages (library, history, stats, schedule, notifications,
 * settings, logs): big serif title, italic dek, tools on the right, closed by a 2px ink rule.
 * On a phone the app bar already shows the title, so the h1 is kept for screen readers only.
 */
import type { ReactNode } from 'react'
import { isMobile } from '@/utils/platform'

export function PageHead({
  title,
  dek,
  children,
}: {
  title: string
  dek?: ReactNode
  children?: ReactNode
}) {
  return (
    <header className="mb-[22px] flex flex-wrap items-end gap-x-6 gap-y-4 border-b-2 border-rule-strong pt-4 pb-[18px] md:pt-9">
      <div className="min-w-0 flex-[1_1_320px]">
        <h1
          className={`font-display text-[40px] md:text-[64px] leading-[0.95] font-bold tracking-[-0.025em] text-ink ${isMobile() ? 'sr-only' : ''}`}
        >
          {title}
        </h1>
        {dek && (
          <p className="font-display text-[17px] leading-snug text-ink-2 italic md:mt-2 md:text-[19px]">
            {dek}
          </p>
        )}
      </div>
      {children && (
        <div className="flex w-full flex-wrap items-center gap-2 md:w-auto">{children}</div>
      )}
    </header>
  )
}

/** Ink-filled segmented control (Anime / Manga, Timeline / Series …). */
export function Seg<T extends string>({
  value,
  options,
  onChange,
  label,
  className = '',
}: {
  value: T
  options: { id: T; label: ReactNode }[]
  onChange: (v: T) => void
  label: string
  className?: string
}) {
  return (
    <div role="group" aria-label={label} className={`inline-flex border border-rule ${className}`}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 border-r border-rule px-3.5 text-[13px] font-semibold last:border-r-0 ${
            value === o.id ? 'bg-ink text-paper' : 'text-ink-2 hover:bg-hover'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Outline button used in page tools (Select, Clear All, Open Stats …). `danger` draws it in flag red. */
export const toolBtn = (danger = false) =>
  `inline-flex min-h-[44px] items-center gap-2 border px-4 text-[15px] font-semibold disabled:opacity-40 ${
    danger ? 'border-flag text-flag hover:bg-flag/10' : 'border-rule-strong text-ink hover:bg-hover'
  }`
