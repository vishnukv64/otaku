/** Outline button used in page tools (Select, Clear All, Open Stats …). `danger` draws it in flag red. */
export const toolBtn = (danger = false) =>
  `inline-flex min-h-[44px] items-center gap-2 border px-4 text-[15px] font-semibold disabled:opacity-40 ${
    danger ? 'border-flag text-flag hover:bg-flag/10' : 'border-rule-strong text-ink hover:bg-hover'
  }`
