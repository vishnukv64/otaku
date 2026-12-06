/**
 * Footer Component
 *
 * Compact global footer displayed on all pages (Zine: a heavy rule, the lockup, small print).
 */

import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { getVersion } from '@tauri-apps/api/app'
import { Lockup } from '@/components/ui/Logo'

export function Footer() {
  const currentYear = new Date().getFullYear()
  const [appVersion, setAppVersion] = useState<string>('')

  useEffect(() => {
    getVersion().then(setAppVersion).catch(console.error)
  }, [])

  return (
    <footer className="mx-6 mt-8 border-t-2 border-rule-strong bg-paper min-[1100px]:mx-14">
      <div className="flex flex-wrap items-center justify-between gap-4 py-4">
        <div className="flex items-center gap-3">
          <Link
            to="/"
            aria-label="Otaku home"
            className="text-lg hover:opacity-80 transition-opacity"
          >
            <Lockup />
          </Link>
          <span className="text-xs text-ink-3">&copy; {currentYear}</span>
        </div>

        <div className="flex items-center gap-3">
          <p className="max-w-md font-display text-[13px] italic text-ink-3">
            Content provided by third-party extensions. For educational purposes only.
          </p>
          {appVersion && (
            <span className="whitespace-nowrap font-mono text-[11px] text-ink-3">
              v{appVersion}
            </span>
          )}
        </div>
      </div>
    </footer>
  )
}
