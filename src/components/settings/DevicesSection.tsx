import { useEffect, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { QRCodeSVG } from 'qrcode.react'
import { Loader2, Smartphone } from 'lucide-react'
import { SettingSection } from './SettingSection'
import { SettingRow } from './SettingRow'
import { SettingToggle } from './SettingToggle'
import { useSyncEnabled, useSyncStore } from '@/store/syncStore'
import { isMobile } from '@/utils/platform'
import {
  formatSynced,
  syncSetRelayUrl,
  validRelayUrl,
  syncApprovePair,
  syncCancelPairing,
  syncRelaySignin,
  syncRelaySignout,
  syncStartPairing,
  syncUnpair,
  type PairingInfo,
} from '@/utils/sync-commands'
import { notifyError } from '@/utils/notify'

interface PairRequest {
  name: string
  platform: string
  words: string[]
}

const btn = ' bg-raised px-3 py-1.5 text-sm font-medium text-ink hover:bg-hover disabled:opacity-50'

/**
 * Settings › Pair & sync. The switch is off by default and gates everything else; the
 * backend runs no engine, listener or relay while it is off. When on: an optional relay
 * URL (bring your own; there is no hosted one), relay sign-in only when one is set, and
 * on the Mac the pairing QR and linked phones.
 */
export function DevicesSection() {
  const enabled = useSyncEnabled()
  const setEnabled = useSyncStore((s) => s.setEnabled)
  const [busy, setBusy] = useState(false)
  const toggle = async (on: boolean) => {
    setBusy(true)
    try {
      await setEnabled(on)
    } catch (e) {
      notifyError('Pair & sync', String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <SettingSection
        title="Pair & sync (experimental)"
        description="Sync progress, library and stats between your Mac and iPhone"
      >
        <SettingRow
          label="Pair & sync"
          description="Off by default. Works on your Wi-Fi; to sync away from home, add a relay you host. There is no hosted relay."
        >
          <SettingToggle value={enabled} onChange={(on) => void toggle(on)} disabled={busy} />
        </SettingRow>
        {enabled && <RelayRows />}
      </SettingSection>
      {enabled && !isMobile() && <MacDevices />}
    </>
  )
}

function RelayRows() {
  const { status, refresh, watch } = useSyncStore()
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => watch(), [watch])
  const relay = status?.relay
  const value = draft ?? relay?.url ?? ''
  const bad = validRelayUrl(value) === null

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      notifyError('Relay', String(e))
    } finally {
      setBusy(false)
      void refresh()
    }
  }
  const save = () => {
    const url = validRelayUrl(value)
    if (url === null || url === (relay?.url ?? '')) return
    void run(() => syncSetRelayUrl(url)).then(() => setDraft(null))
  }

  return (
    <>
      <SettingRow
        label="Relay URL"
        description={
          bad
            ? 'Use a wss:// or ws:// address, or leave it empty.'
            : 'Optional. Your own relay, for syncing away from your Wi-Fi. Empty = Wi-Fi only.'
        }
      >
        <input
          type="url"
          inputMode="url"
          aria-label="Relay URL"
          aria-invalid={bad}
          value={value}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => e.key === 'Enter' && save()}
          className={`min-h-[44px] w-[240px] border bg-sheet px-3 text-sm text-ink outline-none focus:border-cobalt max-sm:w-full ${bad ? 'border-flag' : 'border-rule'}`}
          placeholder="wss://relay.example.com"
          spellCheck={false}
          autoCapitalize="off"
        />
      </SettingRow>
      {relay?.url && (
        <SettingRow
          label="Relay sign-in"
          description={
            relay.signedIn
              ? `Signed in${relay.email ? ` as ${relay.email}` : ''}`
              : 'Only if your relay asks for a sign-in. An open relay needs none.'
          }
        >
          {relay.signedIn ? (
            <button className={btn} onClick={() => void run(syncRelaySignout)} disabled={busy}>
              Sign out
            </button>
          ) : (
            <button className={btn} onClick={() => void run(syncRelaySignin)} disabled={busy}>
              Sign in
            </button>
          )}
        </SettingRow>
      )}
    </>
  )
}

/** Mac side of Pair & sync: QR + code, approve words, linked phones with revoke. */
function MacDevices() {
  const { status, refresh, watch } = useSyncStore()
  const [pairing, setPairing] = useState<PairingInfo | null>(null)
  const [request, setRequest] = useState<PairRequest | null>(null)
  const [left, setLeft] = useState(0)
  const [busy, setBusy] = useState(false)

  useEffect(() => watch(), [watch])

  useEffect(() => {
    const offs: Promise<() => void>[] = [
      listen<PairRequest>('sync://pair-request', (e) => setRequest(e.payload)),
      listen('sync://pair-expired', () => {
        setPairing(null)
        setRequest(null)
      }),
      listen('sync://pair-state', () => {
        setPairing(null)
        setRequest(null)
        void refresh()
      }),
    ]
    return () => offs.forEach((p) => void p.then((f) => f()))
  }, [refresh])

  useEffect(() => {
    if (!pairing) return
    const t = setInterval(
      () => setLeft(Math.max(0, Math.round((pairing.expiresAt - Date.now()) / 1000))),
      500
    )
    return () => clearInterval(t)
  }, [pairing])

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      notifyError('Devices', String(e))
    } finally {
      setBusy(false)
      void refresh()
    }
  }

  const start = () =>
    run(async () => {
      const p = await syncStartPairing()
      setPairing(p)
      setLeft(Math.round((p.expiresAt - Date.now()) / 1000))
    })

  const phones = status?.devices.filter((d) => d.role === 'phone') ?? []
  return (
    <SettingSection title="Devices" description="Pair a phone and manage linked phones">
      <SettingRow
        label="Link a phone"
        description="Open Otaku on your phone → You → Pair & sync, then scan."
      >
        {pairing ? (
          <button
            className={btn}
            onClick={() => void syncCancelPairing().then(() => setPairing(null))}
          >
            Cancel
          </button>
        ) : (
          <button className={btn} onClick={() => void start()} disabled={busy}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : 'Show QR'}
          </button>
        )}
      </SettingRow>

      {pairing && !request && (
        <div className="flex flex-wrap items-center gap-6 py-4">
          <div className="bg-[#fff] p-3">
            <QRCodeSVG value={pairing.qr} size={176} />
          </div>
          <div className="space-y-2 text-sm text-ink-2">
            <div>Or enter on the phone:</div>
            <div className="font-mono text-3xl tracking-[0.3em] text-ink" aria-label="Pairing code">
              {pairing.code}
            </div>
            <div className="font-mono text-xs">{pairing.lan || 'no LAN address'}</div>
            <div>
              Expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} · single use
            </div>
            {!pairing.relayUrl && (
              <div className="text-ink-2">No relay set, so the phone must be on this Wi-Fi.</div>
            )}
          </div>
        </div>
      )}

      {request && (
        <div className="space-y-3 py-4">
          <div className="text-sm text-ink">
            <strong>{request.name || 'A phone'}</strong> wants to pair. Check these words match the
            phone:
          </div>
          <div className="flex gap-3 font-display text-xl font-bold text-ink">
            {request.words.map((w, i) => (
              <span key={`${w}-${i}`}>{w}</span>
            ))}
          </div>
          <div className="flex gap-2">
            <button
              className={`${btn} !bg-cobalt !text-on-accent`}
              onClick={() => void run(() => syncApprovePair(true)).then(() => setRequest(null))}
            >
              Approve
            </button>
            <button
              className={btn}
              onClick={() => void run(() => syncApprovePair(false)).then(() => setRequest(null))}
            >
              Reject
            </button>
          </div>
        </div>
      )}

      {phones.length === 0 && <div className="py-3 text-sm text-ink-2">No phones linked yet.</div>}
      {phones.map((d) => (
        <SettingRow
          key={d.id}
          label={d.name}
          description={`${d.connected ? 'Online' : 'Offline'} · synced ${formatSynced(d.lastSynced)}${d.queued ? ` · ${d.queued} queued` : ''}`}
        >
          <div className="flex items-center gap-2">
            <Smartphone size={16} className="text-ink-3" aria-hidden="true" />
            <button
              className={btn}
              onClick={() => void run(() => syncUnpair(d.id))}
              disabled={busy}
            >
              Revoke
            </button>
          </div>
        </SettingRow>
      ))}
    </SettingSection>
  )
}
