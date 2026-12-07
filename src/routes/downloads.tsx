/**
 * Downloads Route - Download Manager Page
 *
 * Renders DownloadPageContent directly as a page (no modal chrome).
 * On mobile, TopNav navigates here instead of opening a modal overlay.
 * On desktop, this route also works as a standalone page.
 */

import { createFileRoute } from '@tanstack/react-router'
import { DownloadPageContent } from '@/components/player/DownloadManager'

export const Route = createFileRoute('/downloads')({
  component: DownloadsPage,
})

function DownloadsPage() {
  return (
    // lg:px-8 + the content's own px-6 = the 56px page gutter every other Zine page uses.
    <div className="mx-auto min-h-screen max-w-4k bg-[var(--color-bg-primary)] lg:px-8">
      <DownloadPageContent />
    </div>
  )
}
