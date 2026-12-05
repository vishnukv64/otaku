import { describe, expect, it, vi } from 'vitest'
import { useSettingsStore } from './settingsStore'

const mockGetAppSetting = vi.hoisted(() => vi.fn())
const mockSetAppSetting = vi.hoisted(() => vi.fn())

vi.mock('@/utils/tauri-commands', () => ({
  getAppSetting: mockGetAppSetting,
  setAppSetting: mockSetAppSetting,
}))

describe('settings store provider migration', () => {
  it('moves a saved AllAnime provider (removed) to KAA and persists it', async () => {
    mockGetAppSetting.mockResolvedValue(
      JSON.stringify({ streamingProvider: 'allanime', providerDefaultVersion: 2 })
    )
    await useSettingsStore.getState().initFromDatabase()

    expect(useSettingsStore.getState().streamingProvider).toBe('kaa')
    const saved = mockSetAppSetting.mock.calls.find(([key]) => key !== 'nsfw_filter')
    expect(saved && JSON.parse(saved[1]).streamingProvider).toBe('kaa')
  })
})
