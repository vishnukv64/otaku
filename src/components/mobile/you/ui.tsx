/**
 * Small phone-only building blocks shared by the You-hub screens
 * (library, history, stats, downloads, notifications, settings, logs, onboarding).
 */
import { ReactNode, useRef } from 'react'
import { AlertCircle, Loader2 } from 'lucide-react'
import { BottomSheet } from '@/components/ui/BottomSheet'

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className = '',
}: {
  value: T
  options: { id: T; label: ReactNode }[]
  onChange: (v: T) => void
  className?: string
}) {
  return (
    <div
      role="tablist"
      className={`flex border border-ink ${className}`}
    >
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={`flex min-h-[44px] flex-1 items-center justify-center gap-1.5 border-r border-ink px-3 text-sm font-semibold last:border-r-0 ${
            value === o.id ? 'bg-ink text-paper' : 'text-ink-2'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Horizontally scrolling underline tabs (status tabs, filters): cobalt rule under the current one. */
export function ChipRow<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { id: T; label: ReactNode; count?: number }[]
  onChange: (v: T) => void
}) {
  return (
    <div className="scrollbar-hide -mx-4 flex gap-1 overflow-x-auto border-b border-rule px-4" role="tablist">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={`inline-flex min-h-[46px] shrink-0 items-center gap-1.5 px-3.5 text-[15px] font-semibold whitespace-nowrap ${
            value === o.id ? 'text-ink shadow-[inset_0_-2px_0_var(--color-cobalt)]' : 'text-ink-2'
          }`}
        >
          {o.label}
          {!!o.count && <span className="text-xs text-ink-3">{o.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function Spinner({ label }: { label: string }) {
  return (
    <div role="status" className="flex flex-col items-center justify-center gap-3 py-20 text-ink-2">
      <Loader2 className="h-8 w-8 animate-spin text-cobalt" aria-hidden="true" />
      <p className="font-display text-[15px] italic">{label}</p>
    </div>
  )
}

export function EmptyState({
  icon,
  title,
  text,
  action,
}: {
  icon?: ReactNode
  title: string
  text?: string
  action?: { label: string; onClick: () => void }
}) {
  return (
    <div className="flex flex-col items-center px-6 py-16 text-center">
      {icon && <div className="mb-4 text-ink-3">{icon}</div>}
      <h2 className="mb-2 font-display text-2xl font-bold text-ink">{title}</h2>
      {text && <p className="max-w-xs font-display text-[15px] text-ink-2">{text}</p>}
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className="mt-5 min-h-[44px] rounded-sm border border-ink px-6 text-sm font-semibold text-ink active:bg-hover"
        >
          {action.label}
        </button>
      )}
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <EmptyState
      icon={<AlertCircle size={40} className="text-flag" aria-hidden="true" />}
      title="Error"
      text={message}
      action={onRetry ? { label: 'Retry', onClick: onRetry } : undefined}
    />
  )
}

/** Destructive confirm in a sheet: flag-red primary, Cancel beside it. */
export function ConfirmSheet({
  isOpen,
  onClose,
  title,
  text,
  confirmLabel,
  onConfirm,
}: {
  isOpen: boolean
  onClose: () => void
  title: string
  text?: ReactNode
  confirmLabel: string
  onConfirm: () => void
}) {
  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[48px] flex-1 rounded-sm border border-ink text-[15px] font-semibold text-ink"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onConfirm()
              onClose()
            }}
            className="min-h-[48px] flex-[1.4] rounded-sm bg-flag text-[15px] font-semibold text-[#fff]"
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      {text && <p className="px-[18px] pb-4 text-[14.5px] text-ink-2">{text}</p>}
    </BottomSheet>
  )
}

/** Long-press (500ms) detector; a long press suppresses the click that follows it. */
export function useLongPress(onLong: () => void) {
  const timer = useRef<number>()
  const fired = useRef(false)
  const cancel = () => window.clearTimeout(timer.current)
  return {
    onTouchStart: () => {
      fired.current = false
      timer.current = window.setTimeout(() => {
        fired.current = true
        onLong()
      }, 500)
    },
    onTouchMove: cancel,
    onTouchEnd: cancel,
    onTouchCancel: cancel,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onClickCapture: (e: React.MouseEvent) => {
      if (fired.current) {
        e.stopPropagation()
        e.preventDefault()
        fired.current = false
      }
    },
  }
}

/** iOS grouped-list container + row used by Settings and sheets. */
export function Group({ title, children, footer }: { title?: string; children: ReactNode; footer?: string }) {
  return (
    <section className="mb-5">
      {title && (
        <h3 className="px-4 pb-1.5 font-display text-[15px] italic text-ink-3">{title}</h3>
      )}
      <div className="overflow-hidden border-y border-rule bg-sheet">
        {children}
      </div>
      {footer && <p className="px-4 pt-1.5 text-xs text-ink-3">{footer}</p>}
    </section>
  )
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B'
  const i = Math.min(3, Math.floor(Math.log(bytes) / Math.log(1024)))
  return `${(bytes / 1024 ** i).toFixed(i ? 1 : 0)} ${['B', 'KB', 'MB', 'GB'][i]}`
}
