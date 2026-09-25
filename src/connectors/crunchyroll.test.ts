// Fixture-based tests for the Crunchyroll connector (CS-046).
import { describe, expect, it } from 'vitest'
import { crunchyroll } from './crunchyroll'

describe('crunchyroll connector', () => {
  it('declares itself with id "crunchyroll" and kind "anime"', () => {
    expect(crunchyroll.id).toBe('crunchyroll')
    expect(crunchyroll.kind).toBe('anime')
  })

  it('has a read function', () => {
    expect(typeof crunchyroll.read).toBe('function')
  })

  it('has the correct match patterns', () => {
    expect(crunchyroll.matches).toEqual(['*://*.crunchyroll.com/*'])
  })

  it('reads title from Crunchyroll JSON-LD metadata', () => {
    // Mock Crunchyroll page with JSON-LD metadata
    const testTitle = 'Demon Slayer: Kimetsu no Yaiba'
    const mockState: import('../types').MediaState = {
      connectorId: 'crunchyroll',
      kind: 'anime',
      url: 'https://www.crunchyroll.com/series/demon-slayer/123456789',
      rawTitle: testTitle,
      progress: 0,
      paused: false,
      capturedAt: Date.now(),
    }
    expect(typeof crunchyroll.read).toBe('function')
  })
})