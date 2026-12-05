import { ChevronRight } from 'lucide-react'
import { KanaMark } from '@/components/ui/Logo'

const features = [
  {
    title: 'Anime Streaming',
    description: 'Stream anime with quality selection and multiple servers',
  },
  { title: 'Manga Reader', description: 'Read manga in single, double, or vertical scroll mode' },
  { title: 'Library & Tracking', description: 'Track progress and organize your watchlist' },
  { title: 'Offline Downloads', description: 'Download episodes and chapters for offline viewing' },
  { title: 'Smart Search', description: 'Find any anime or manga with spotlight search' },
  { title: 'Continue Watching', description: 'Resume right where you left off' },
]

interface WelcomePageProps {
  onGetStarted: () => void
}

// Zine welcome (zine-onboarding.html): masthead over a double rule, serif tagline,
// numbered feature list, one cobalt Get Started.
export function WelcomePage({ onGetStarted }: WelcomePageProps) {
  return (
    <div className="min-h-screen flex items-center justify-center overflow-auto bg-paper text-ink">
      <div className="w-full max-w-[980px] px-6 py-12 pt-[calc(48px+var(--sat,0px))] sm:px-8 sm:py-16">
        <div className="animate-onboarding-fade-up flex items-center justify-center gap-4">
          <KanaMark className="h-12 w-12 sm:h-14 sm:w-14" />
          <h1 className="font-display text-[44px] sm:text-[52px] font-bold leading-none tracking-[-0.02em]">
            Otaku
          </h1>
        </div>
        <div className="mt-6 border-t-4 border-double border-rule-strong" />
        <p
          className="animate-onboarding-fade-up mt-5 mb-8 text-center font-display text-[20px] text-ink-2"
          style={{ animationDelay: '100ms' }}
        >
          Your anime &amp; manga companion
        </p>

        <ol className="grid grid-cols-1 sm:grid-cols-3 sm:gap-x-7">
          {features.map((f, i) => (
            <li
              key={f.title}
              className="animate-onboarding-fade-up grid grid-cols-[36px_minmax(0,1fr)] sm:grid-cols-[50px_minmax(0,1fr)] gap-2 border-t border-rule py-3.5"
              style={{ animationDelay: `${200 + i * 60}ms` }}
            >
              <span className="font-display text-[26px] leading-none text-ink-3">{i + 1}</span>
              <span>
                <b className="block font-display text-[21px] font-bold leading-tight">{f.title}</b>
                <span className="text-[13px] leading-relaxed text-ink-2">{f.description}</span>
              </span>
            </li>
          ))}
        </ol>

        <div className="mt-8 flex justify-center">
          <button
            onClick={onGetStarted}
            className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 bg-cobalt px-[22px] text-[15px] font-semibold text-on-accent hover:bg-cobalt-hover"
          >
            <ChevronRight size={18} aria-hidden="true" />
            Get Started
          </button>
        </div>
      </div>
    </div>
  )
}
