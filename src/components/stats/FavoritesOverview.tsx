/**
 * FavoritesOverview — Overview of user's favorited content with counts,
 * genre tags, and most recent favorite.
 */

import { Heart, Tv, BookOpen } from 'lucide-react'
import type { FavoritesStats } from '@/utils/tauri-commands'

interface FavoritesOverviewProps {
  data: FavoritesStats | null
}

export function FavoritesOverview({ data }: FavoritesOverviewProps) {
  const isEmpty = !data || data.total_favorites === 0

  return (
    <div className="self-start border border-rule bg-sheet p-6">
      <h2 className="font-display text-[22px] leading-tight font-bold text-ink mb-6">Favorites</h2>

      {isEmpty ? (
        <p className="text-center text-sm text-ink-3">
          Add favorites from your library to see them here
        </p>
      ) : (
        <div className="space-y-5">
          {/* Stats grid */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {/* Total favorites */}
            <div className="flex flex-col items-center gap-2 p-4  bg-[rgba(245,197,24,0.06)]">
              <div className="text-[rgba(245,197,24,0.9)]">
                <Heart size={22} fill="currentColor" />
              </div>
              <span className="text-2xl font-bold text-ink">
                {data!.total_favorites}
              </span>
              <span className="text-xs text-ink-3">Total</span>
            </div>

            {/* Anime favorites */}
            <div className="flex flex-col items-center gap-2 p-4  bg-cobalt/6">
              <div className="text-cobalt">
                <Tv size={22} />
              </div>
              <span className="text-2xl font-bold text-ink">
                {data!.anime_favorites}
              </span>
              <span className="text-xs text-ink-3">Anime</span>
            </div>

            {/* Manga favorites */}
            <div className="flex flex-col items-center gap-2 p-4  bg-ink-2">
              <div className="text-[var(--color-info)]">
                <BookOpen size={22} />
              </div>
              <span className="text-2xl font-bold text-ink">
                {data!.manga_favorites}
              </span>
              <span className="text-xs text-ink-3">Manga</span>
            </div>
          </div>

          {/* Top genres */}
          {data!.top_genres.length > 0 && (
            <div>
              <h3 className="text-sm font-medium text-ink-2 mb-2">
                Top Genres
              </h3>
              <div className="flex flex-wrap gap-2">
                {data!.top_genres.map((genre) => (
                  <span
                    key={genre}
                    className="px-2.5 py-1 rounded-full text-xs font-medium bg-[rgba(245,197,24,0.1)] text-[rgba(245,197,24,0.9)]"
                  >
                    {genre}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Most recent favorite */}
          {data!.recent_favorite_title && (
            <div>
              <h3 className="text-sm font-medium text-ink-2 mb-1">
                Most Recent
              </h3>
              <p className="text-sm text-ink truncate">
                {data!.recent_favorite_title}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
