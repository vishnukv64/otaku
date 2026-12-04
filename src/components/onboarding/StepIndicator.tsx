interface StepIndicatorProps {
  totalSteps: number
  currentStep: number
}

export function StepIndicator({ totalSteps, currentStep }: StepIndicatorProps) {
  return (
    <div className="flex items-center gap-2" role="group" aria-label="Setup progress">
      {Array.from({ length: totalSteps }, (_, i) => (
        <div
          key={i}
          className={`w-2 h-2 rounded-full border border-ink ${i <= currentStep ? 'bg-ink' : ''}`}
          aria-current={i === currentStep ? 'step' : undefined}
        />
      ))}
    </div>
  )
}
