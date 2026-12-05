interface SettingRowProps {
  label: string
  description?: string
  children: React.ReactNode
  /** Greys the row and shows this reason instead of the description. */
  disabledReason?: string
}

export function SettingRow({ label, description, children, disabledReason }: SettingRowProps) {
  return (
    <div
      className={`flex min-h-[56px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-1 py-3 ${disabledReason ? 'opacity-50 [&_*]:pointer-events-none' : ''}`}
    >
      <div className="min-w-0 flex-1 basis-40">
        <div className="text-[15px] font-semibold text-ink">{label}</div>
        {(disabledReason || description) && (
          <div className="mt-0.5 text-[13px] text-ink-2">{disabledReason ?? description}</div>
        )}
      </div>
      {/* Sliders and text fields take the full row under the label on a phone; toggles and pickers sit trailing */}
      <div className="shrink-0 max-sm:[&:has(input[type=range])]:w-full max-sm:[&:has(input[type=url])]:w-full max-sm:[&:has(input[type=url])]:shrink">
        {children}
      </div>
    </div>
  )
}
