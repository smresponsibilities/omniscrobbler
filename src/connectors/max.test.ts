// Fixture-based tests for the Max connector (CS-046).
import { describe, expect, it } from 'vitest'
import { max } from './max'

describe('max connector', () => {
  it('declares itself with id "max" and kind "movie"', () => {
    expect(max.id).toBe('max')
    expect(max.kind).toBe('movie')
  })

  it('has a read function', () => {
    expect(typeof max.read).toBe('function')
  })

  it('has the correct match patterns', () => {
    expect(max.matches).toEqual([
      '*://*.max.com/*',
      '*://*.hbomax.com/*',
    ])
  })
})