/**
 * YourType — a fun "personality type" card derived from genre preferences
 * and rating patterns. Purely frontend logic, no backend call needed.
 */

import { Sparkles } from 'lucide-react'
import type { GenreStat, ScoreDistribution } from '@/utils/tauri-commands'

interface YourTypeProps {
  topGenres: GenreStat[] | null
  scores: ScoreDistribution | null
}

interface OtakuType {
  name: string
  description: string
  gradient: string
}

function deriveType(topGenre: string): OtakuType {
  const g = topGenre.toLowerCase()

  if (g === 'action' || g === 'adventure') {
    return {
      name: 'The Thrill Seeker',
      description:
        'You live for the adrenaline rush. If there are no explosions in the first five minutes, you are already reaching for the next episode.',
      gradient: 'var(--color-sheet)',
    }
  }
  if (g === 'romance' || g === 'drama') {
    return {
      name: 'The Romantic',
      description:
        'You feel every confession, every heartbreak, every lingering glance. Your tissue box is always within reach.',
      gradient: 'var(--color-sheet)',
    }
  }
  if (g === 'comedy' || g === 'slice of life') {
    return {
      name: 'The Chill Vibes Enjoyer',
      description:
        'Why stress when you can laugh? You appreciate the beauty in everyday life and a good running gag.',
      gradient: 'var(--color-sheet)',
    }
  }
  if (g === 'horror' || g === 'thriller' || g === 'mystery') {
    return {
      name: 'The Detective',
      description:
        'You are always three steps ahead, piecing together clues before the reveal. Nothing gets past you.',
      gradient: 'var(--color-sheet)',
    }
  }
  if (g === 'fantasy' || g === 'sci-fi') {
    return {
      name: 'The World Builder',
      description:
        'Ordinary reality is overrated. You crave expansive lore, magic systems, and civilizations beyond imagination.',
      gradient: 'var(--color-sheet)',
    }
  }
  if (g === 'sports') {
    return {
      name: 'The Competitor',
      description:
        'Win or lose, it is all about the grind. You find inspiration in every training arc and last-second comeback.',
      gradient: 'var(--color-sheet)',
    }
  }
  if (g === 'music') {
    return {
      name: 'The Audiophile',
      description:
        'The soundtrack hits different. You can tell a great anime by its opening theme alone.',
      gradient: 'var(--color-sheet)',
    }
  }

  return {
    name: 'The Eclectic',
    description:
      'You refuse to be boxed in. From shonen to seinen, mecha to iyashikei — your taste knows no bounds.',
    gradient: 'var(--color-sheet)',
  }
}

function getCriticLabel(avg: number): string {
  if (avg > 7.5) return 'generous'
  if (avg >= 5) return 'fair'
  return 'tough'
}

export function YourType({ topGenres, scores }: YourTypeProps) {
  if (!topGenres || topGenres.length === 0) {
    return (
      <div className="border border-rule bg-sheet p-6">
        <h2 className="font-display text-[22px] leading-tight font-bold text-ink">Your Otaku Type</h2>
        <p className="text-sm text-[var(--color-text-muted)] mt-2">
          Watch or read more to discover your type!
        </p>
      </div>
    )
  }

  const topGenre = topGenres[0].genre
  const otakuType = deriveType(topGenre)
  const top3 = topGenres.slice(0, 3).map((g) => g.genre)

  return (
    <div
      className="border border-rule p-6 relative overflow-hidden"
      style={{ background: otakuType.gradient }}
    >
      {/* Decorative sparkle pattern */}
      <div className="absolute top-4 right-4 text-ink/[0.06]">
        <Sparkles size={80} strokeWidth={1} />
      </div>
      <div className="absolute bottom-3 left-3 text-ink/[0.06] rotate-45">
        <Sparkles size={48} strokeWidth={1} />
      </div>

      {/* Section title */}
      <div className="relative mb-4">
        <p className="text-xs font-medium uppercase tracking-widest text-ink-3 mb-3">
          Your Otaku Type
        </p>

        {/* Type name */}
        <h2 className="text-2xl sm:text-3xl font-display font-bold text-ink mb-2">
          {otakuType.name}
        </h2>

        {/* Description */}
        <p className="text-sm text-ink-2 leading-relaxed max-w-md">
          {otakuType.description}
        </p>
      </div>

      {/* Top genres */}
      <div className="relative mt-5 pt-4 border-t border-rule">
        <p className="text-xs text-ink-3 mb-2">Based on your top genres</p>
        <div className="flex flex-wrap gap-2">
          {top3.map((genre) => (
            <span
              key={genre}
              className="px-3 py-1 text-xs font-medium rounded-full border border-rule text-ink"
            >
              {genre}
            </span>
          ))}
        </div>
      </div>

      {/* Rating critic line */}
      {scores && scores.total_rated > 0 && (
        <div className="relative mt-4">
          <p className="text-xs text-ink-3">
            You rate{' '}
            <span className="text-ink font-semibold">{scores.average_score.toFixed(1)}</span>{' '}
            on average —{' '}
            <span className="text-ink font-semibold">{getCriticLabel(scores.average_score)}</span>{' '}
            critic
          </p>
        </div>
      )}
    </div>
  )
}
