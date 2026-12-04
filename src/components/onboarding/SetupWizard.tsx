import { useState } from 'react'
import { ArrowLeft, Shield, Download, LayoutGrid } from 'lucide-react'
import { StepIndicator } from './StepIndicator'
import { SettingToggle } from '@/components/settings/SettingToggle'
import { SettingDropdown } from '@/components/settings/SettingDropdown'
import { useSettingsStore } from '@/store/settingsStore'
import { isMobile } from '@/utils/platform'

const qualityOptions = [
  { value: 'auto', label: 'Auto (Recommended)' },
  { value: '1080p', label: '1080p' },
  { value: '720p', label: '720p' },
  { value: '480p', label: '480p' },
  { value: '360p', label: '360p' },
]

const gridOptions: Array<{
  value: 'compact' | 'comfortable' | 'spacious'
  label: string
  cols: number
}> = [
  { value: 'compact', label: 'Compact', cols: 5 },
  { value: 'comfortable', label: 'Comfortable', cols: 4 },
  { value: 'spacious', label: 'Spacious', cols: 3 },
]

interface StepConfig {
  id: string
  icon: typeof Shield
  title: string
  description: string
}

const allSteps: StepConfig[] = [
  {
    id: 'nsfw',
    icon: Shield,
    title: 'Content Filter',
    description: 'Enable to show adult content in search results and recommendations.',
  },
  {
    id: 'quality',
    icon: Download,
    title: 'Download Quality',
    description: 'Choose the default quality for downloaded episodes.',
  },
  {
    id: 'grid',
    icon: LayoutGrid,
    title: 'Grid Density',
    description: 'Choose how many items to show per row in your library.',
  },
]

interface SetupWizardProps {
  onComplete: () => void
  onBack: () => void
}

export function SetupWizard({ onComplete, onBack }: SetupWizardProps) {
  const mobile = isMobile()
  // Skip download quality step on mobile
  const steps = mobile ? allSteps.filter((s) => s.id !== 'quality') : allSteps

  const [currentStep, setCurrentStep] = useState(0)
  const nsfwFilter = useSettingsStore((s) => s.nsfwFilter)
  const downloadQuality = useSettingsStore((s) => s.defaultDownloadQuality)
  const gridDensity = useSettingsStore((s) => s.gridDensity)

  const step = steps[currentStep]
  const isLast = currentStep === steps.length - 1

  const handleNext = () => {
    if (isLast) {
      onComplete()
    } else {
      setCurrentStep((s) => s + 1)
    }
  }

  const handleBack = () => {
    if (currentStep === 0) {
      onBack()
    } else {
      setCurrentStep((s) => s - 1)
    }
  }

  return (
    <div
      className={`min-h-screen flex flex-col bg-paper text-ink ${
        mobile ? 'px-6 pt-[calc(12px+var(--sat))] pb-[calc(24px+var(--sab))]' : 'px-8'
      }`}
    >
      {/* Top bar */}
      <div className="flex items-center justify-between py-4">
        <button
          onClick={handleBack}
          className="flex min-h-[44px] items-center gap-1 text-sm font-semibold text-ink hover:underline"
        >
          <ArrowLeft className="w-4 h-4" />
          Back
        </button>
        <button
          onClick={onComplete}
          className="min-h-[44px] px-2 text-sm text-ink-3 hover:text-ink"
        >
          Skip
        </button>
      </div>

      {/* Step content — centered */}
      <div className="flex-1 flex flex-col items-center justify-center max-w-md mx-auto w-full">
        {/* Zine step head (zine-onboarding.html): step count, icon, serif title over a heavy rule. */}
        <p className="font-display italic text-base text-cobalt mb-3">
          Step {currentStep + 1} of {steps.length}
        </p>
        <step.icon key={step.id} className="animate-onboarding-fade-up w-8 h-8 text-ink mb-3" aria-hidden="true" />

        <h2 className="font-display text-[34px] font-bold leading-tight text-ink mb-2 text-center w-full border-b-2 border-rule-strong pb-3">
          {step.title}
        </h2>

        <p className="text-sm text-ink-2 text-center mt-2 mb-8 max-w-xs">
          {step.description}
        </p>

        {/* Control widget per step */}
        <div className="w-full flex justify-center mb-10">
          {step.id === 'nsfw' && (
            <div className="flex items-center gap-4">
              <span className="text-sm text-ink-2">
                {nsfwFilter ? 'Enabled' : 'Disabled'}
              </span>
              <SettingToggle
                value={nsfwFilter}
                onChange={(v) =>
                  useSettingsStore.getState().updateSettings({ nsfwFilter: v })
                }
              />
            </div>
          )}

          {step.id === 'quality' && (
            <SettingDropdown
              value={downloadQuality}
              options={qualityOptions}
              onChange={(v) =>
                useSettingsStore
                  .getState()
                  .updateSettings({
                    defaultDownloadQuality: v as SettingsStore['defaultDownloadQuality'],
                  })
              }
            />
          )}

          {step.id === 'grid' && (
            <div className="flex gap-3">
              {gridOptions.map((opt) => (
                <button
                  key={opt.value}
                  onClick={() =>
                    useSettingsStore
                      .getState()
                      .updateSettings({ gridDensity: opt.value })
                  }
                  aria-pressed={gridDensity === opt.value}
                  className={`flex flex-col items-center gap-2 p-4 border ${
                    gridDensity === opt.value
                      ? 'border-ink bg-[var(--color-current)] shadow-[inset_0_-3px_0_var(--color-cobalt)]'
                      : 'border-rule hover:border-ink'
                  }`}
                >
                  {/* Mini grid preview */}
                  <div
                    className="grid gap-1"
                    style={{
                      gridTemplateColumns: `repeat(${opt.cols}, 1fr)`,
                      width: '48px',
                    }}
                  >
                    {Array.from({ length: opt.cols * 2 }, (_, i) => (
                      <div
                        key={i}
                        className={`aspect-[2/3] ${gridDensity === opt.value ? 'bg-ink' : 'bg-rule'}`}
                      />
                    ))}
                  </div>
                  <span
                    className={`text-xs ${gridDensity === opt.value ? 'text-ink font-bold' : 'text-ink-2'}`}
                  >
                    {opt.label}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Step indicator dots */}
        <div className="mb-8">
          <StepIndicator totalSteps={steps.length} currentStep={currentStep} />
        </div>

        {/* Next / Finish button */}
        <button
          onClick={handleNext}
          className="px-[22px] min-h-[44px] max-sm:w-full bg-cobalt text-on-accent font-semibold text-[15px] hover:bg-cobalt-hover"
        >
          {isLast ? 'Finish' : 'Next'}
        </button>
      </div>
    </div>
  )
}

// Type helper to avoid importing the full store type
type SettingsStore = ReturnType<typeof useSettingsStore.getState>
