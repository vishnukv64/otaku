import { Play, BookOpen, Library, Download, Search, FastForward } from 'lucide-react'
import { FeatureCard } from './FeatureCard'
import { isMobile } from '@/utils/platform'
import { KanaMark } from '@/components/ui/Logo'

const features = [
  {
    icon: Play,
    title: 'Anime Streaming',
    description: 'Stream anime with quality selection and multiple servers',
    accentColor: 'var(--color-cobalt)',
  },
  {
    icon: BookOpen,
    title: 'Manga Reader',
    description: 'Read manga in single, double, or vertical scroll mode',
    accentColor: 'var(--color-cobalt)',
  },
  {
    icon: Library,
    title: 'Library & Tracking',
    description: 'Track progress and organize your watchlist',
    accentColor: 'var(--color-cobalt)',
  },
  {
    icon: Download,
    title: 'Offline Downloads',
    description: 'Download episodes and chapters for offline viewing',
    accentColor: 'var(--color-cobalt)',
  },
  {
    icon: Search,
    title: 'Smart Search',
    description: 'Find any anime or manga with spotlight search',
    accentColor: 'var(--color-cobalt)',
  },
  {
    icon: FastForward,
    title: 'Continue Watching',
    description: 'Resume right where you left off',
    accentColor: 'var(--color-cobalt)',
  },
]

interface WelcomePageProps {
  onGetStarted: () => void
}

export function WelcomePage({ onGetStarted }: WelcomePageProps) {
  const mobile = isMobile()

  return (
    <div className="min-h-screen flex flex-col items-center justify-center relative overflow-auto">
      {/* Subtle radial gradient overlay */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'none',
        }}
      />

      <div
        className={`relative z-10 w-full flex flex-col items-center ${
          mobile ? 'px-6 py-12 pt-[calc(12px+var(--sat))]' : 'px-8 py-16 max-w-3xl mx-auto'
        }`}
      >
        {/* Logo */}
        <span className="animate-onboarding-fade-up mb-4" style={{ animationDelay: '0ms' }}>
          <KanaMark label="Otaku" className="h-20 w-20" />
        </span>

        {/* Title */}
        <h1
          className="animate-onboarding-fade-up text-4xl font-bold text-ink mb-2"
          style={{ animationDelay: '100ms' }}
        >
          OTAKU
        </h1>

        {/* Tagline */}
        <p
          className={`animate-onboarding-fade-up text-[var(--color-text-secondary)] text-base ${mobile ? 'mb-6' : 'mb-10'}`}
          style={{ animationDelay: '200ms' }}
        >
          Your anime &amp; manga companion
        </p>

        {/* Feature Cards */}
        <div
          className={
            mobile
              ? 'w-full grid grid-cols-2 gap-3 mb-8'
              : 'w-full grid grid-cols-3 gap-4 mb-12'
          }
        >
          {features.map((feature, i) => (
            <FeatureCard
              key={feature.title}
              icon={feature.icon}
              title={feature.title}
              description={feature.description}
              accentColor={feature.accentColor}
              delay={300 + i * 80}
              mobile={mobile}
            />
          ))}
        </div>

        {/* CTA Button */}
        <button
          onClick={onGetStarted}
          className={`animate-onboarding-fade-up px-8 py-3 min-h-[48px] rounded-xl ${mobile ? 'w-full' : ''} bg-cobalt text-white font-semibold text-base hover:bg-cobalt-hover transition-all active:scale-95`}
          style={{ animationDelay: `${300 + features.length * 80 + 100}ms` }}
        >
          Get Started
        </button>
      </div>
    </div>
  )
}
