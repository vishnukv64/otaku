/**
 * ActivityChart — recharts AreaChart with period toggle (7D/30D/90D/All)
 */

import { useState, useEffect } from 'react'
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts'
import { getDailyActivity } from '@/utils/tauri-commands'
import type { DailyActivity } from '@/utils/tauri-commands'

const periods = [
  { label: '7D', days: 7 },
  { label: '30D', days: 30 },
  { label: '90D', days: 90 },
  { label: 'All', days: 0 },
] as const

function formatDateLabel(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00')
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

interface CustomTooltipProps {
  active?: boolean
  payload?: Array<{ value: number; dataKey: string }>
  label?: string
}

function CustomTooltip({ active, payload, label }: CustomTooltipProps) {
  if (!active || !payload || !label) return null
  return (
    <div className="rounded-lg bg-[var(--color-hover)] p-3 shadow-lg text-sm">
      <p className="text-[var(--color-text-secondary)] mb-1">{formatDateLabel(label)}</p>
      {payload.map((entry) => (
        <p key={entry.dataKey} className="text-[var(--color-text-primary)]">
          <span
            className="inline-block w-2.5 h-2.5 rounded-full mr-2"
            style={{
              backgroundColor:
                entry.dataKey === 'watch_minutes' ? 'var(--color-accent-primary)' : 'var(--color-ink-2)',
            }}
          />
          {entry.dataKey === 'watch_minutes' ? 'Anime' : 'Manga'}: {Math.round(entry.value)} min
          {entry.dataKey === 'read_minutes' ? ' (estimated)' : ''}
        </p>
      ))}
    </div>
  )
}

export function ActivityChart() {
  const [selectedPeriod, setSelectedPeriod] = useState(3) // All time default
  const [data, setData] = useState<DailyActivity[]>([])
  const [loading, setLoading] = useState(true)

  // Fetch data when period changes (including initial mount)
  // Note: setLoading(true) is called in the button onClick handler below
  // (and initialized as true for the first render) to avoid setState in effect body.
  useEffect(() => {
    let cancelled = false
    getDailyActivity(periods[selectedPeriod].days)
      .then((result) => {
        if (!cancelled) setData(result)
      })
      .catch((err) => {
        console.error('Failed to fetch daily activity:', err)
        if (!cancelled) setData([])
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [selectedPeriod])

  const isEmpty =
    !data || data.length === 0 || data.every((d) => d.watch_minutes === 0 && d.read_minutes === 0)

  return (
    <div className="border border-rule bg-sheet p-6 max-sm:p-4">
      <div className="flex items-center justify-between mb-6">
        <h2 className="font-display text-[22px] leading-tight font-bold text-ink">Activity</h2>
        <div className="flex gap-1 rounded-lg bg-[var(--color-hover)] p-1">
          {periods.map((p, i) => (
            <button
              key={p.label}
              onClick={() => { setSelectedPeriod(i); setLoading(true) }}
              className={`px-3 py-1 rounded-md text-sm font-medium transition-colors ${
                selectedPeriod === i
                  ? 'bg-ink text-paper shadow-sm'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="h-64 flex items-center justify-center">
          <div className="w-6 h-6 border-2 border-[var(--color-accent-primary)] border-t-transparent rounded-full animate-spin" />
        </div>
      ) : isEmpty ? (
        <div className="h-64 flex items-center justify-center text-[var(--color-ink-3)]">
          Start watching or reading to see your activity trend
        </div>
      ) : (
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data!} margin={{ top: 5, right: 5, bottom: 5, left: 0 }}>
              <defs>
                <linearGradient id="colorAnime" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="color-mix(in srgb, var(--color-cobalt) 80%, transparent)" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="color-mix(in srgb, var(--color-cobalt) 80%, transparent)" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="colorManga" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--color-ink-2)" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="var(--color-ink-2)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis
                dataKey="date"
                tickFormatter={formatDateLabel}
                tick={{ fontSize: 12, fill: 'var(--color-ink-3)' }}
                axisLine={false}
                tickLine={false}
                interval="preserveStartEnd"
              />
              <YAxis
                tick={{ fontSize: 12, fill: 'var(--color-ink-3)' }}
                axisLine={false}
                tickLine={false}
                width={40}
                tickFormatter={(v: number) => `${Math.round(v)}m`}
              />
              <Tooltip content={<CustomTooltip />} />
              <Area
                type="monotone"
                dataKey="watch_minutes"
                stroke="color-mix(in srgb, var(--color-cobalt) 90%, transparent)"
                fill="url(#colorAnime)"
                strokeWidth={2}
                animationDuration={800}
                animationEasing="ease-out"
                dot={false}
              />
              <Area
                type="monotone"
                dataKey="read_minutes"
                stroke="var(--color-ink-2)"
                fill="url(#colorManga)"
                strokeWidth={2}
                animationDuration={800}
                animationEasing="ease-out"
                dot={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Legend */}
      {!isEmpty && !loading && (
        <div className="flex items-center gap-6 mt-4 text-sm text-[var(--color-text-secondary)]">
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-full bg-[var(--color-accent-primary)]" />
            Anime
          </div>
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-full bg-ink-2" />
            Manga (estimated)
          </div>
        </div>
      )}
    </div>
  )
}
