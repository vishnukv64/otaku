import { describe, expect, it } from 'vitest'
import { stripTags } from './stripTags'

describe('stripTags', () => {
  it('leaves plain text unchanged', () => {
    expect(stripTags('Just text.')).toBe('Just text.')
  })

  it('removes simple tags', () => {
    expect(stripTags('<b>x</b>')).toBe('x')
  })

  it('leaves no tag behind for nested fragments', () => {
    expect(stripTags('<scr<script>ipt>alert(1)')).not.toContain('<script')
  })
})
