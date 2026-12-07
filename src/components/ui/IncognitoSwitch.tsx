/**
 * The one incognito control (mock: zine-incognito.html): the rightmost item top-right of the
 * masthead, phone app bar, player top bar and reader band. Off = outlined, On = solid ink;
 * the word On/Off is always shown so the state never depends on colour.
 */
import { HatGlasses } from 'lucide-react'
import { useIncognitoStore } from '@/store/incognitoStore'
import { incognitoToast, notifyError } from '@/utils/notify'

interface Props {
  /** Phone bars: icon + On/Off, the word "Incognito" stays in the aria-label */
  compact?: boolean
  /** Over video or the reader: night surface, readable on any frame */
  overlay?: boolean
  className?: string
}

export function IncognitoSwitch({ compact, overlay, className = '' }: Props) {
  const on = useIncognitoStore((s) => s.on)
  const setIncognito = useIncognitoStore((s) => s.setIncognito)

  const toggle = async () => {
    try {
      await setIncognito(!on)
      if (on) incognitoToast('Incognito off.', 'Nothing from that session was saved.')
      else incognitoToast('Incognito on.', 'Nothing you watch or read is saved until you turn it off.')
    } catch (e) {
      notifyError('Incognito', `Could not turn incognito ${on ? 'off' : 'on'}: ${e}`)
    }
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={`Incognito ${on ? 'on' : 'off'}`}
      title={on ? 'Incognito on: nothing is saved' : 'Incognito off'}
      onClick={toggle}
      data-theme={overlay ? 'night' : undefined}
      className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap border text-[13px] font-semibold leading-none ${
        compact ? 'px-2.5' : 'px-3'
      } ${
        on
          ? 'border-ink bg-ink text-paper'
          : `border-ink text-ink ${overlay ? 'bg-[rgba(10,12,16,0.78)]' : 'bg-transparent hover:bg-hover'}`
      } focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt ${className}`}
    >
      <HatGlasses size={18} aria-hidden="true" />
      {!compact && <span>Incognito</span>}
      <b className="min-w-[2.1em] text-left font-bold">{on ? 'On' : 'Off'}</b>
    </button>
  )
}
