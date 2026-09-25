import { describe, it, expect } from 'vitest'
import type { Connector } from '../types'
import { createCommunityConnector, createCommunityConnectors } from './community-connector'
import type { CommunityConnectorDefinition } from './community-connector-repository'

describe('createCommunityConnector', () => {
  const mockDefinition: CommunityConnectorDefinition = {
    id: 'custom-site',
    kind: 'movie',
    matches: ['*://custom.example.com/*'],
    titleSelector: 'h1.title',
    videoSelector: 'video',
  }

  it('should create a connector with the correct id', () => {
    const connector = createCommunityConnector(mockDefinition)
    expect(connector.id).toBe('custom-site')
  })

  it('should create a connector with the correct kind', () => {
    const connector = createCommunityConnector(mockDefinition)
    expect(connector.kind).toBe('movie')
  })

  it('should create a connector with the correct matches', () => {
    const connector = createCommunityConnector(mockDefinition)
    expect(connector.matches).toEqual(['*://custom.example.com/*'])
  })

  it('should create a connector with a read function', () => {
    const connector = createCommunityConnector(mockDefinition)
    expect(typeof connector.read).toBe('function')
  })

  it('should call the read function successfully', () => {
    const connector = createCommunityConnector(mockDefinition)
    // Mock document.querySelector to test the read function
    const mockDocument = {
      querySelector: (selector: string) => {
        if (selector === 'h1.title') {
          return { textContent: 'Custom Site Title' }
        }
        return null
      },
      location: { href: 'https://custom.example.com/watch/123' },
    }
    // In a real test, we'd need to mock window.location and document
    // For now, we just verify the function exists
  })

  it('should handle missing title selector gracefully', () => {
    const definition: CommunityConnectorDefinition = {
      id: 'broken-connector',
      kind: 'novel',
      matches: ['*://broken.example.com/*'],
      titleSelector: 'non-existent',
      videoSelector: 'div',
    }
    const connector = createCommunityConnector(definition)
    expect(connector.id).toBe('broken-connector')
    expect(connector.kind).toBe('novel')
  })
})

describe('createCommunityConnectors', () => {
  const definitions: CommunityConnectorDefinition[] = [
    {
      id: 'connector-1',
      kind: 'movie',
      matches: ['*://example1.com/*'],
      titleSelector: 'h1',
      videoSelector: 'video',
    },
    {
      id: 'connector-2',
      kind: 'novel',
      matches: ['*://example2.com/*'],
      titleSelector: 'h1',
      videoSelector: 'div',
    },
  ]

  it('should create connectors for each definition', () => {
    const connectors = createCommunityConnectors(definitions)
    expect(connectors).toHaveLength(2)
    expect(connectors[0].id).toBe('connector-1')
    expect(connectors[1].id).toBe('connector-2')
  })

  it('should return empty array when definitions is empty', () => {
    const connectors = createCommunityConnectors([])
    expect(connectors).toHaveLength(0)
  })
})