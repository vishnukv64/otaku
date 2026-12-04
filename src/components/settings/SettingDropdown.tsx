import { useState, useRef, useEffect } from 'react'
import { ChevronDown, Check } from 'lucide-react'
import { BottomSheet, SheetOption } from '@/components/ui/BottomSheet'
import { isMobile } from '@/utils/platform'

interface Option {
  value: string
  label: string
}

interface SettingDropdownProps {
  value: string
  options: Option[]
  onChange: (value: string) => void
  /** Phone picker sheet title */
  title?: string
}

export function SettingDropdown({ value, options, onChange, title }: SettingDropdownProps) {
  const [isOpen, setIsOpen] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  const selectedOption = options.find(opt => opt.value === value)

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Close on escape key
  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false)
      }
    }

    if (isOpen) {
      document.addEventListener('keydown', handleEscape)
      return () => document.removeEventListener('keydown', handleEscape)
    }
  }, [isOpen])

  if (isMobile()) {
    return (
      <>
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          className="flex min-h-[44px] items-center gap-1.5 text-[15px] text-ink-2"
        >
          <span>{selectedOption?.label || 'Select...'}</span>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        <BottomSheet isOpen={isOpen} onClose={() => setIsOpen(false)} title={title ?? 'Choose'}>
          {options.map((option) => (
            <SheetOption
              key={option.value}
              checked={option.value === value}
              onClick={() => {
                onChange(option.value)
                setIsOpen(false)
              }}
            >
              {option.label}
            </SheetOption>
          ))}
        </BottomSheet>
      </>
    )
  }

  return (
    <div ref={dropdownRef} className="relative">
      {/* Dropdown trigger button */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center justify-between gap-2
          bg-sheet
          text-ink
          border border-rule
          
          px-3
          py-1.5
          min-w-[120px] sm:min-w-[150px]
          cursor-pointer
          hover:bg-hover
          focus:outline-none
          focus:ring-2
          focus:ring-cobalt
          focus:ring-opacity-50
          transition-colors
        "
      >
        <span>{selectedOption?.label || 'Select...'}</span>
        <ChevronDown
          size={16}
          className={`text-ink-2 transition-transform ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      {/* Dropdown menu */}
      {isOpen && (
        <div className="absolute top-full left-0 right-0 mt-1 z-50
          bg-paper
          border border-rule-strong
          
          overflow-hidden
        ">
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => {
                onChange(option.value)
                setIsOpen(false)
              }}
              className={`
                w-full flex items-center justify-between gap-2
                px-3 py-2
                text-left
                text-ink
                hover:bg-hover
                transition-colors
                ${option.value === value ? 'bg-raised font-semibold' : ''}
              `}
            >
              <span>{option.label}</span>
              {option.value === value && (
                <Check size={16} className="text-cobalt" />
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
