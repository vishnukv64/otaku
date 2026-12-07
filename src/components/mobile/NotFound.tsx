import { Link } from '@tanstack/react-router'
import { Home, ArrowLeft } from 'lucide-react'

/** Phone 404 (mock: design/files/you.html "Not found"). */
export function NotFound() {
  return (
    <div className="mx-auto max-w-[520px] px-6 pt-10 text-center">
      <div className="border-b-2 border-rule-strong pb-5">
        <div
          className="font-display text-[120px] leading-none font-bold text-ink"
          aria-hidden="true"
        >
          404
        </div>
        <h1 className="mt-2 font-display text-[30px] leading-tight font-bold text-ink">
          Page not found
        </h1>
      </div>
      <p className="mt-4 mb-6 font-display text-[17px] text-ink-2 italic">
        The page you're looking for doesn't exist or has been moved.
      </p>
      <div className="flex gap-3 justify-center">
        <button
          onClick={() => window.history.back()}
          className="min-h-[44px] px-5 border border-rule-strong text-ink font-semibold flex items-center gap-2"
        >
          <ArrowLeft size={20} /> Go Back
        </button>
        <Link
          to="/"
          className="min-h-[44px] px-5 bg-cobalt text-on-accent font-semibold flex items-center gap-2"
        >
          <Home size={20} /> Home
        </Link>
      </div>
    </div>
  )
}
