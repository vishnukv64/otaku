import { HSTREAM_EXTENSION } from '@/extensions/hstream-extension'
import { createAnikotoExtension } from '@/extensions/anikoto-extension'
import { HAHO_EXTENSION } from '@/extensions/haho-extension'
import { KAA_EXTENSION } from '@/extensions/kaa-extension'
import type { StreamingProviderMode } from '@/store/settingsStore'

const ALL_PROVIDERS: { value: StreamingProviderMode; label: string; extended?: boolean }[] = [
  { value: 'kaa', label: 'KickAssAnime' },
  { value: 'anikoto', label: 'Anikoto' },
  { value: 'hstream', label: 'hstream.moe', extended: true },
]

/** Providers the picker offers; extended-catalog ones only while that setting is on. */
export function streamingProviders(extendedCatalog: boolean) {
  return ALL_PROVIDERS.filter((p) => extendedCatalog || !p.extended)
}

export function streamingProviderLabel(provider: StreamingProviderMode): string {
  return ALL_PROVIDERS.find((p) => p.value === provider)?.label ?? provider
}

/**
 * Provider to use for this show: with the extended catalog on, restricted titles
 * always stream from hstream (the regular providers carry none of them);
 * everything else uses the user's pick.
 */
export function providerForMedia(
  selected: StreamingProviderMode,
  extendedCatalog: boolean,
  media: { restricted?: boolean } | null | undefined
): StreamingProviderMode {
  return extendedCatalog && media?.restricted === true ? 'hstream' : selected
}

/**
 * Automatic fallback for restricted titles hstream has no match for. Not a
 * StreamingProviderMode: never user-picked, never listed in the picker.
 */
export const FALLBACK_PROVIDER = { label: 'haho.moe', extension: HAHO_EXTENSION }

/** Next provider in the list, for the "Try another provider" button. */
export function nextStreamingProvider(
  provider: StreamingProviderMode,
  extendedCatalog: boolean
): StreamingProviderMode {
  const list = streamingProviders(extendedCatalog)
  const i = list.findIndex((p) => p.value === provider)
  return list[(i + 1) % list.length].value
}

interface AnikotoUrls {
  anikotoApiBaseUrl: string
  anikotoSiteBaseUrl: string
  anikotoYotochanBaseUrl: string
}

/**
 * Extension code for a provider; every provider is matched by title search and
 * uses episode ids "{slug}::{episodeNumber}".
 */
export function slugProviderExtension(provider: StreamingProviderMode, urls: AnikotoUrls): string {
  if (provider === 'kaa') return KAA_EXTENSION
  if (provider === 'hstream') return HSTREAM_EXTENSION
  return createAnikotoExtension({
    apiBaseUrl: urls.anikotoApiBaseUrl,
    siteBaseUrl: urls.anikotoSiteBaseUrl,
    yotochanBaseUrl: urls.anikotoYotochanBaseUrl,
  })
}
