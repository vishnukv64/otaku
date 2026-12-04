/**
 * CompletionFunnel — Shows how many series users start vs complete (finish rate)
 * with horizontal progress bars for anime and manga.
 */

import type { CompletionRateStats } from '@/utils/tauri-commands'

interface CompletionFunnelProps {
  data: CompletionRateStats | null
}

function FunnelBar({
  label,
  started,
  completed,
  rate,
  color,
}: {
  label: string
  started: number
  completed: number
  rate: number
  color: string
}) {
  const isEmpty = started === 0 && completed === 0

  return (
    <div className="flex-1 min-w-0">
      <h3 className="text-sm font-medium text-[var(--color-text-secondary)] mb-3">{label}</h3>

      {isEmpty ? (
        <p className="text-sm text-[var(--color-ink-3)]">
          {label === 'Anime' ? 'Start watching to track!' : 'Start reading to track!'}
        </p>
      ) : (
        <>
          <div className="flex items-baseline gap-2 mb-2">
            <span className="text-3xl font-bold text-[var(--color-text-primary)]">
              {Math.round(rate)}%
            </span>
            <span className="text-sm text-[var(--color-ink-3)]">finish rate</span>
          </div>

          <div className="h-3 rounded-full bg-[var(--color-hover)] overflow-hidden mb-2">
            <div
              className="h-full rounded-full transition-all duration-700 ease-out"
              style={{
                width: `${Math.max(rate, 2)}%`,
                backgroundColor: color,
              }}
            />
          </div>

          <p className="text-xs text-[var(--color-ink-3)]">
            {started} started → {completed} completed
          </p>
        </>
      )}
    </div>
  )
}

export function CompletionFunnel({ data }: CompletionFunnelProps) {
  return (
    <div className="border border-rule bg-sheet p-6">
      <h2 className="font-display text-[22px] leading-tight font-bold text-ink mb-6">
        Completion Rate
      </h2>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-8">
        <FunnelBar
          label="Anime"
          started={data?.anime_started ?? 0}
          completed={data?.anime_completed ?? 0}
          rate={data?.anime_rate ?? 0}
          color="color-mix(in srgb, var(--color-cobalt) 90%, transparent)"
        />
        <FunnelBar
          label="Manga"
          started={data?.manga_started ?? 0}
          completed={data?.manga_completed ?? 0}
          rate={data?.manga_rate ?? 0}
          color="var(--color-ink-2)"
        />
      </div>
    </div>
  )
}
