/**
 * HistoryEntry — Single timeline row showing cover, progress, and actions.
 *
 * Anime rows: "EP 4 · 14:32 / 23:45"
 * Manga rows: "Ch. 12.5 · Page 8/24"
 */

import { displayTitle } from '@/utils/mediaHelpers'
import { useState } from 'react'
import { Play, X, Check, MoreHorizontal, Trash2 } from 'lucide-react'
import { BottomSheet, SheetOption } from '@/components/ui/BottomSheet'
import { isMobile } from '@/utils/platform'
import { useNavigate } from '@tanstack/react-router'
import { useProxiedImage } from '@/hooks/useProxiedImage'
import {
  removeWatchHistoryEntry,
  removeReadingHistoryEntry,
  type HistoryEntry as HistoryEntryType,
} from '@/utils/tauri-commands'
import { notifySuccess, notifyError } from '@/utils/notify'

interface HistoryEntryProps {
  entry: HistoryEntryType
  onRemoved: (entry: HistoryEntryType) => void
}

function formatSeconds(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

function formatChapterNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1)
}

function relativeTimestamp(iso: string): string {
  const date = new Date(iso)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffMin = Math.floor(diffMs / 60000)
  if (diffMin < 1) return 'Just now'
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHrs = Math.floor(diffMin / 60)
  if (diffHrs < 24) return `${diffHrs}h ago`
  const diffDays = Math.floor(diffHrs / 24)
  if (diffDays === 1) {
    return `Yesterday at ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
  }
  return (
    date.toLocaleDateString([], { month: 'short', day: 'numeric' }) +
    ` at ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
  )
}

export function HistoryEntry({ entry, onRemoved }: HistoryEntryProps) {
  const navigate = useNavigate()
  const { src: coverSrc } = useProxiedImage(entry.media.cover_url || '')

  const [menuOpen, setMenuOpen] = useState(false)
  const mobile = isMobile()
  const isAnime = entry.type === 'watch'
  const isCompleted = entry.completed

  // Progress calculation
  let progressPercent = 0
  let progressLabel = ''

  if (isAnime) {
    const epNum = entry.episode_number ?? 0
    const cur = entry.progress_seconds ?? 0
    const dur = entry.duration ?? 0
    progressLabel = `EP ${epNum}`
    if (dur > 0) {
      progressPercent = (cur / dur) * 100
      progressLabel += ` \u00b7 ${formatSeconds(cur)} / ${formatSeconds(dur)}`
    }
  } else {
    const chNum = entry.chapter_number ?? 0
    const curPage = entry.current_page ?? 0
    const totalPages = entry.total_pages ?? 0
    progressLabel = `Ch. ${formatChapterNumber(chNum)}`
    if (totalPages > 0) {
      progressPercent = (curPage / totalPages) * 100
      progressLabel += ` \u00b7 Page ${curPage}/${totalPages}`
    }
  }

  const handleResume = () => {
    if (isAnime) {
      navigate({
        to: '/watch',
        search: { malId: entry.media.id, episodeId: entry.episode_id ?? undefined },
      })
    } else {
      navigate({
        to: '/read',
        search: {
          extensionId: entry.media.extension_id || '',
          mangaId: entry.media.id,
          chapterId: entry.chapter_id ?? undefined,
          malId: entry.media.id,
        },
      })
    }
  }

  const handleRemove = async (e?: React.MouseEvent) => {
    e?.stopPropagation()
    const meta = {
      metadata: {
        media_id: entry.media.id,
        ...(entry.media.cover_url
          ? { thumbnail: entry.media.cover_url, image: entry.media.cover_url }
          : {}),
      },
    }
    try {
      if (isAnime && entry.episode_id) {
        await removeWatchHistoryEntry(entry.media.id, entry.episode_id)
      } else if (!isAnime && entry.chapter_id) {
        await removeReadingHistoryEntry(entry.media.id, entry.chapter_id)
      }
      onRemoved(entry)
      notifySuccess('Removed', `Removed "${entry.media.title}" entry from history`, meta)
    } catch (err) {
      console.error('Failed to remove history entry:', err)
      notifyError('Error', 'Failed to remove history entry', meta)
    }
  }

  return (
    <div className="flex items-center gap-3 border-b border-rule py-2.5 hover:bg-hover transition-colors group/entry">
      {/* Cover thumbnail */}
      <button
        onClick={handleResume}
        className="flex-shrink-0 w-12 h-16 overflow-hidden bg-[var(--color-panel)] relative"
      >
        {coverSrc ? (
          <img
            src={coverSrc}
            alt={displayTitle(entry.media)}
            className="w-full h-full object-cover"
            loading="lazy"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-[var(--color-text-dim)]">
            <Play size={16} />
          </div>
        )}
      </button>

      {/* Info */}
      <div className="flex-1 min-w-0">
        <h4 className="font-display text-[17px] font-semibold text-ink truncate">
          {displayTitle(entry.media)}
        </h4>
        <p className="text-xs text-ink-3 mt-0.5">{progressLabel}</p>
        {mobile && (
          <p className="text-[0.7rem] text-[var(--color-text-dim)]">
            {relativeTimestamp(entry.timestamp)}
          </p>
        )}

        {/* Progress bar or checkmark */}
        {isCompleted ? (
          <div className="flex items-center gap-1 mt-1.5">
            <Check size={12} className="text-[var(--color-green)]" />
            <span className="text-[0.65rem] text-[var(--color-green)]">Completed</span>
          </div>
        ) : (
          <div className="mt-1.5 h-[3px] w-full max-w-[180px] bg-rule overflow-hidden">
            <div
              className="h-full"
              style={{
                width: `${Math.min(progressPercent, 100)}%`,
                background: 'var(--accent-gradient-h)',
              }}
            />
          </div>
        )}
      </div>

      {/* Timestamp */}
      <span className="hidden sm:block flex-shrink-0 text-[0.7rem] text-[var(--color-text-dim)] whitespace-nowrap">
        {relativeTimestamp(entry.timestamp)}
      </span>

      {/* Actions */}
      {mobile ? (
        <>
          <button
            onClick={() => setMenuOpen(true)}
            aria-label={`Actions for ${entry.media.title}`}
            className="flex h-11 w-11 flex-shrink-0 items-center justify-center text-ink-2"
          >
            <MoreHorizontal size={20} />
          </button>
          <BottomSheet
            isOpen={menuOpen}
            onClose={() => setMenuOpen(false)}
            title={displayTitle(entry.media)}
          >
            <SheetOption
              icon={<Play size={18} />}
              onClick={() => {
                setMenuOpen(false)
                handleResume()
              }}
            >
              Resume
            </SheetOption>
            <SheetOption
              destructive
              icon={<Trash2 size={18} />}
              onClick={() => {
                setMenuOpen(false)
                void handleRemove()
              }}
            >
              Remove from history
            </SheetOption>
          </BottomSheet>
        </>
      ) : (
        <div className="flex items-center gap-1 flex-shrink-0 opacity-0 group-hover/entry:opacity-100 transition-opacity">
          <button
            onClick={handleResume}
            className="grid h-9 w-9 place-items-center text-ink-2 hover:bg-hover hover:text-ink"
            title="Resume"
          >
            <Play size={14} />
          </button>
          <button
            onClick={handleRemove}
            className="grid h-9 w-9 place-items-center text-ink-2 hover:bg-hover hover:text-flag"
            title="Remove"
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  )
}
