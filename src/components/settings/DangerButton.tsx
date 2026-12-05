import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { ConfirmSheet } from '@/components/mobile/you/ui'
import { isMobile } from '@/utils/platform'

interface DangerButtonProps {
  onClick: () => void | Promise<void>
  label: string
  confirmMessage: string
  disabled?: boolean
}

export function DangerButton({ onClick, label, confirmMessage, disabled }: DangerButtonProps) {
  const [showConfirm, setShowConfirm] = useState(false)
  const [isLoading, setIsLoading] = useState(false)

  const handleConfirm = async () => {
    setIsLoading(true)
    try {
      await onClick()
      setShowConfirm(false)
    } catch (error) {
      console.error('Action failed:', error)
    } finally {
      setIsLoading(false)
    }
  }

  if (isMobile()) {
    return (
      <>
        <button
          onClick={() => setShowConfirm(true)}
          disabled={disabled}
          className="min-h-[44px] whitespace-nowrap px-1 text-[15px] font-semibold text-cobalt disabled:opacity-50"
        >
          {label}
        </button>
        <ConfirmSheet
          isOpen={showConfirm}
          onClose={() => setShowConfirm(false)}
          title={`${label}?`}
          text={confirmMessage}
          confirmLabel={label}
          onConfirm={() => void handleConfirm()}
        />
      </>
    )
  }

  return (
    <div className="relative">
      <button
        onClick={() => setShowConfirm(true)}
        disabled={disabled || showConfirm}
        className="bg-flag
          hover:opacity-90
          disabled:opacity-50
          disabled:cursor-not-allowed
          text-white
          
          px-3 sm:px-4
          py-1.5 sm:py-2
          text-xs sm:text-sm
          font-medium
          transition-colors
          whitespace-nowrap
        "
      >
        {label}
      </button>

      {showConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[rgba(21,21,26,0.5)]"
          onClick={() => setShowConfirm(false)}
        >
          <div
            className="bg-paper border border-flag/30  p-4 max-w-sm w-full"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-2 text-sm text-flag mb-4">
              <AlertTriangle size={18} className="mt-0.5 flex-shrink-0" />
              <span>{confirmMessage}</span>
            </div>
            <div className="flex gap-2">
              <button
                onClick={handleConfirm}
                disabled={isLoading}
                className="flex-1 bg-flag hover:opacity-90 disabled:opacity-50 text-white px-3 py-2 text-sm font-medium transition-colors"
              >
                {isLoading ? 'Processing...' : 'Confirm'}
              </button>
              <button
                onClick={() => setShowConfirm(false)}
                disabled={isLoading}
                className="flex-1 border border-rule-strong hover:bg-hover disabled:opacity-50 text-ink  px-3 py-2 text-sm font-medium transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
