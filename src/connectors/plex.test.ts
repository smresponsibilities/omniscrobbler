// Fixture-based tests for the Plex connector (CS-046).
import { describe, expect, it } from 'vitest'
import { plex } from './plex'

describe('plex connector', () => {
  it('declares itself with id "plex" and kind "movie"', () => {
    expect(plex.id).toBe('plex')
    expect(plex.kind).toBe('movie')
  })

  it('has a read function', () => {
    expect(typeof plex.read).toBe('function')
  })

  it('has the correct match patterns', () => {
    expect(plex.matches).toEqual([
      '*://*.plex.tv/*',
      '*://localhost:32400/*',
    ])
  })
})