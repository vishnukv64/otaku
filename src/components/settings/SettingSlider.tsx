interface SettingSliderProps {
  value: number
  min: number
  max: number
  step: number
  onChange: (value: number) => void
  formatValue?: (value: number) => string
}

export function SettingSlider({
  value,
  min,
  max,
  step,
  onChange,
  formatValue = (v) => String(v)
}: SettingSliderProps) {
  // Calculate percentage for the filled track
  const percentage = ((value - min) / (max - min)) * 100

  return (
    <div className="flex items-center gap-3 sm:gap-4 min-w-[140px] sm:min-w-[220px] max-sm:w-full">
      <div className="relative flex-1 h-6 max-sm:h-11 flex items-center">
        {/* Track background */}
        <div className="absolute w-full h-1 bg-rule" />

        {/* Filled track */}
        <div
          className="absolute h-1 bg-cobalt"
          style={{ width: `${percentage}%` }}
        />

        {/* Actual input (transparent, for interaction) */}
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="relative w-full h-6 max-sm:h-11 appearance-none bg-transparent cursor-pointer z-10
            [&::-webkit-slider-thumb]:appearance-none
            [&::-webkit-slider-thumb]:w-5
            [&::-webkit-slider-thumb]:h-5
                        [&::-webkit-slider-thumb]:bg-ink
            [&::-webkit-slider-thumb]:border-2
            [&::-webkit-slider-thumb]:border-paper
            [&::-webkit-slider-thumb]:cursor-pointer
            [&::-moz-range-thumb]:w-5
            [&::-moz-range-thumb]:h-5
                        [&::-moz-range-thumb]:bg-ink
            [&::-moz-range-thumb]:border-2
            [&::-moz-range-thumb]:border-paper
            [&::-moz-range-thumb]:cursor-pointer
            [&::-moz-range-track]:bg-transparent
            [&::-webkit-slider-runnable-track]:bg-transparent"
        />
      </div>

      {/* Value display */}
      <span className="min-w-[3.5rem] text-right text-sm font-semibold text-ink tabular-nums">
        {formatValue(value)}
      </span>
    </div>
  )
}
