/**
 * One row of the Zine resume list (zine-home.html .cw): still, serif title, detail line,
 * thin progress rule, and trailing actions. Shared by Continue Watching and Continue Reading.
 */
import type { ReactNode } from 'react'
import { useProxiedImage } from '@/hooks/useProxiedImage'

interface ResumeRowProps {
  cover?: string
  title: string
  detail: string
  /** 0-100; omitted hides the rule */
  progress?: number
  resumeLabel: string
  onResume: () => void
  actions: ReactNode
}

export function ResumeRow({
  cover,
  title,
  detail,
  progress,
  resumeLabel,
  onResume,
  actions,
}: ResumeRowProps) {
  const { src } = useProxiedImage(cover || '')
  return (
    <article className="relative grid grid-cols-[72px_minmax(0,1fr)_auto] md:grid-cols-[96px_minmax(0,1fr)_auto] items-center gap-3.5 border-t border-rule py-3">
      <button
        onClick={onResume}
        aria-label={resumeLabel}
        className="block h-11 md:h-14 overflow-hidden bg-raised"
      >
        {src && <img src={src} alt="" loading="lazy" className="w-full h-full object-cover" />}
      </button>
      <button
        onClick={onResume}
        className="min-w-0 text-left pb-2.5"
        tabIndex={-1}
        aria-hidden="true"
      >
        <b className="block font-display text-[17px] font-bold leading-tight text-ink truncate">
          {title}
        </b>
        <span className="text-xs text-ink-3">{detail}</span>
      </button>
      <div className="flex items-center">{actions}</div>
      {progress != null && (
        <span
          role="progressbar"
          aria-label="Progress"
          aria-valuenow={Math.round(progress)}
          aria-valuemin={0}
          aria-valuemax={100}
          className="absolute left-[86px] md:left-[110px] right-14 md:right-[104px] bottom-3 h-0.5 bg-rule"
        >
          <i className="block h-full bg-cobalt" style={{ width: `${Math.min(100, progress)}%` }} />
        </span>
      )}
    </article>
  )
}

export function ResumeSkeleton() {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 md:gap-x-10" aria-busy="true">
      {Array.from({ length: 4 }).map((_, i) => (
        <span key={i} className="block h-[81px] border-t border-rule bg-raised/60" />
      ))}
    </div>
  )
}
