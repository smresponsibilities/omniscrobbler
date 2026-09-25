// Fixture-based tests for the Amazon Prime connector (CS-046).
import { describe, expect, it } from 'vitest'
import { amazonPrime } from './amazon-prime'

describe('amazon-prime connector', () => {
  it('declares itself with id "amazon-prime" and kind "movie"', () => {
    expect(amazonPrime.id).toBe('amazon-prime')
    expect(amazonPrime.kind).toBe('movie')
  })

  it('has a read function', () => {
    expect(typeof amazonPrime.read).toBe('function')
  })

  it('has the correct match patterns', () => {
    expect(amazonPrime.matches).toEqual([
      '*://*.amazon.com/*',
      '*://*.primevideo.com/*',
    ])
  })
})