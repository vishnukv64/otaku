interface SettingToggleProps {
  value: boolean
  onChange: (value: boolean) => void
  disabled?: boolean
}

/** Square ink switch: on fills cobalt, the knob is paper. */
export function SettingToggle({ value, onChange, disabled }: SettingToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      disabled={disabled}
      onClick={() => !disabled && onChange(!value)}
      className="group relative inline-flex min-h-[44px] items-center disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span
        className={`relative inline-block h-[26px] w-[46px] border-2 transition-colors ${value ? 'border-cobalt bg-cobalt' : 'border-ink-3 bg-transparent'}`}
      >
        <span
          className={`absolute top-[2px] h-[18px] w-[18px] transition-[left] ${value ? 'left-[22px] bg-on-accent' : 'left-[2px] bg-ink-3'}`}
        />
      </span>
    </button>
  )
}
