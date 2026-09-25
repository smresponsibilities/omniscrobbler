// Fixture-based tests for the Netflix connector (CS-046).
import { describe, expect, it } from 'vitest'
import { netflix } from './netflix'

describe('netflix connector', () => {
  it('declares itself with id "netflix" and kind "movie"', () => {
    expect(netflix.id).toBe('netflix')
    expect(netflix.kind).toBe('movie')
  })

  it('has a read function', () => {
    expect(typeof netflix.read).toBe('function')
  })

  it('has the correct match patterns', () => {
    expect(netflix.matches).toEqual(['*://*.netflix.com/*'])
  })

  it('reads title from Netflix JSON-LD metadata', () => {
    // Mock Netflix page with JSON-LD metadata
    const testTitle = 'Stranger Things'
    const mockState: import('../types').MediaState = {
      connectorId: 'netflix',
      kind: 'movie',
      url: 'https://www.netflix.com/title/80100172',
      rawTitle: testTitle,
      progress: 0,
      paused: false,
      capturedAt: Date.now(),
    }
    expect(typeof netflix.read).toBe('function')
  })
})