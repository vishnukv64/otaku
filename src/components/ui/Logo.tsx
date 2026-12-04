/**
 * Kana オ mark and the Otaku lockup (mock: .praxis/design/redesign-2026-12/logos/kana.svg,
 * lockup per logo-kana.html). Strokes follow the theme: ink for the frame, accent for the diagonal.
 */
export function KanaMark({ className = '', label }: { className?: string; label?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <g fill="none" strokeWidth={8} strokeLinejoin="miter">
        <path stroke="var(--color-ink)" d="M10 22H54 M38 8V49Q38 56 31 56H26" />
        <path stroke="var(--color-cobalt)" d="M36 27L11 52" />
      </g>
    </svg>
  )
}

/** Mark + serif wordmark; size it with a font-size class (mark is 1.15em, gap .32em). */
export function Lockup({ className = '' }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-[.32em] font-display font-bold leading-none tracking-[-0.01em] whitespace-nowrap text-ink ${className}`}
    >
      <KanaMark className="h-[1.15em] w-[1.15em] shrink-0" />
      Otaku
    </span>
  )
}
