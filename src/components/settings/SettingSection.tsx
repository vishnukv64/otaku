/** A titled group of setting rows: serif caption over rows split by hairline rules. */
export function SettingSection({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: React.ReactNode
}) {
  return (
    <section className="mt-7 first:mt-5">
      <h3 className="px-1 font-display text-[20px] leading-tight font-bold text-ink">{title}</h3>
      {description && (
        <p className="mt-0.5 px-1 font-display text-[15px] text-ink-2 italic">{description}</p>
      )}
      <div className="mt-2 border-y border-rule [&>*+*]:border-t [&>*+*]:border-rule">
        {children}
      </div>
    </section>
  )
}
