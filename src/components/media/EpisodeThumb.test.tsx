import { describe, expect, it } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import { EpisodeThumb } from './EpisodeThumb'

describe('EpisodeThumb', () => {
  it('falls back to the show art, then renders nothing once both fail', () => {
    const { container } = render(<EpisodeThumb src="still.jpg" fallback="cover.jpg" />)
    fireEvent.error(container.querySelector('img')!)
    expect(container.querySelector('img')!.getAttribute('src')).toBe('cover.jpg')
    fireEvent.error(container.querySelector('img')!)
    expect(container.innerHTML).toBe('')
  })
})
