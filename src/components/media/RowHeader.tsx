/**
 * Zine section head (zine-home.html .row / .row-h): a heavy rule above a serif title,
 * optional italic subtitle and a "See all ›" link on the right.
 */
import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { ChevronRight } from 'lucide-react'

interface RowHeaderProps {
  title: ReactNode
  sub?: ReactNode
  moreHref?: string
  moreText?: string
  /** Extra controls on the right (scroll arrows etc.) */
  children?: ReactNode
}

export function RowHeader({
  title,
  sub,
  moreHref,
  moreText = 'See all',
  children,
}: RowHeaderProps) {
  return (
    <div className="flex flex-wrap items-center gap-3 mb-3.5">
      <h2 className="font-display font-bold text-ink text-[26px] sm:text-[30px] leading-tight tracking-[-0.01em]">
        {title}
      </h2>
      {sub && <span className="font-display italic text-base text-ink-3">{sub}</span>}
      {(moreHref || children) && (
        <div className="ml-auto flex items-center gap-1">
          {children}
          {moreHref && (
            <Link
              to={moreHref}
              className="inline-flex min-h-[44px] items-center gap-1 text-sm font-bold text-cobalt hover:underline"
            >
              {moreText}
              <ChevronRight size={16} />
            </Link>
          )}
        </div>
      )}
    </div>
  )
}

/** The rule-topped section every home row sits in. */
export function RowSection({
  children,
  className = '',
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`mt-9 border-t-2 border-rule-strong pt-3 ${className}`}>{children}</section>
  )
}
