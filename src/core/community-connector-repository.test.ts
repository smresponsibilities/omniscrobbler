import { describe, it, expect } from 'vitest';
import {
  createCommunityConnectorRepository,
  addConnectorDefinition,
  removeConnectorDefinition,
  clearConnectors,
  fetchConnectorDefinition,
  verifySignature,
  signConnector,
  getConnectors,
} from './community-connector-repository';
import type { CommunityConnectorDefinition } from './community-connector-repository';

describe('Community Connector Repository', () => {
  const mockUrl = 'https://example.com/connectors.json';

  describe('createCommunityConnectorRepository', () => {
    it('should create a repository with default enabled state', () => {
      const repo = createCommunityConnectorRepository(mockUrl);
      expect(repo.url).toBe(mockUrl);
      expect(repo.enabled).toBe(true);
      expect(repo.connectors).toEqual([]);
    });

    it('should create a repository with enabled=false', () => {
      const repo = createCommunityConnectorRepository(mockUrl, false);
      expect(repo.enabled).toBe(false);
    });
  });

  describe('addConnectorDefinition', () => {
    it('should add a connector definition to the repository', () => {
      const repo = createCommunityConnectorRepository(mockUrl);
      const definition: CommunityConnectorDefinition = {
        id: 'test-connector',
        kind: 'movie',
        matches: ['*://test.example.com/*'],
        titleSelector: 'h1.title',
        videoSelector: 'video',
      };
      addConnectorDefinition(repo, definition);
      expect(repo.connectors).toHaveLength(1);
      expect(repo.connectors[0]?.id).toBe('test-connector');
    });
  });

  describe('removeConnectorDefinition', () => {
    it('should remove a connector definition by id', () => {
      const repo = createCommunityConnectorRepository(mockUrl);
      const definition: CommunityConnectorDefinition = {
        id: 'test-connector',
        kind: 'movie',
        matches: ['*://test.example.com/*'],
        titleSelector: 'h1.title',
        videoSelector: 'video',
      };
      addConnectorDefinition(repo, definition);
      const removed = removeConnectorDefinition(repo, 'test-connector');
      expect(removed).toBe(true);
      expect(repo.connectors).toHaveLength(0);
    });

    it('should return false when connector not found', () => {
      const repo = createCommunityConnectorRepository(mockUrl);
      const removed = removeConnectorDefinition(repo, 'non-existent');
      expect(removed).toBe(false);
    });
  });

  describe('clearConnectors', () => {
    it('should clear all connector definitions', () => {
      const repo = createCommunityConnectorRepository(mockUrl);
      addConnectorDefinition(repo, {
        id: 'connector-1',
        kind: 'movie',
        matches: ['*://example1.com/*'],
        titleSelector: 'h1',
        videoSelector: 'video',
      });
      addConnectorDefinition(repo, {
        id: 'connector-2',
        kind: 'movie',
        matches: ['*://example2.com/*'],
        titleSelector: 'h1',
        videoSelector: 'video',
      });
      clearConnectors(repo);
      expect(repo.connectors).toHaveLength(0);
    });
  });

  describe('getConnectors', () => {
    it('should return an empty array when no connectors are added', () => {
      const repo = createCommunityConnectorRepository(mockUrl);
      expect(getConnectors(repo)).toEqual([]);
    });

    it('should return all added connectors', () => {
      const repo = createCommunityConnectorRepository(mockUrl);
      addConnectorDefinition(repo, {
        id: 'connector-1',
        kind: 'movie',
        matches: ['*://example1.com/*'],
        titleSelector: 'h1',
        videoSelector: 'video',
      });
      addConnectorDefinition(repo, {
        id: 'connector-2',
        kind: 'novel',
        matches: ['*://example2.com/*'],
        titleSelector: 'h1',
        videoSelector: 'div',
      });
      expect(getConnectors(repo)).toHaveLength(2);
    });
  });

  describe('fetchConnectorDefinition', () => {
    it('should throw when repository is disabled', async () => {
      const repo = createCommunityConnectorRepository(mockUrl, false);
      await expect(fetchConnectorDefinition(repo, 'any-id')).rejects.toThrow(
        'Community connector repository is not enabled',
      );
    });

    it('should fetch the connector definition matching the requested connectorId', async () => {
      const repo = createCommunityConnectorRepository(mockUrl, true);
      const definitions = [
        { id: 'meta', metadata: true },
        { id: 'connector-a', kind: 'movie', matches: ['*://a.com/*'] },
        { id: 'connector-b', kind: 'manga', matches: ['*://b.com/*'] },
      ];
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async () =>
        new Response(JSON.stringify(definitions), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      try {
        const result = await fetchConnectorDefinition(repo, 'connector-b');
        expect(result.id).toBe('connector-b');
        expect(result.kind).toBe('manga');
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('should throw when the requested connectorId is not found', async () => {
      const repo = createCommunityConnectorRepository(mockUrl, true);
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async () =>
        new Response(JSON.stringify([{ id: 'connector-a' }]), { status: 200 });
      try {
        await expect(fetchConnectorDefinition(repo, 'missing-id')).rejects.toThrow(
          "Connector definition 'missing-id' not found",
        );
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  describe('verifySignature', () => {
    it('should reject an empty signature', () => {
      const repo = createCommunityConnectorRepository(mockUrl);
      expect(verifySignature(repo, 'any-id', '')).toBe(false);
    });

    it('should reject a wrongly signed definition', () => {
      const repo = createCommunityConnectorRepository(mockUrl);
      expect(verifySignature(repo, 'test-connector', 'invalid-signature-123')).toBe(false);
    });

    it('should return true for a validly signed definition', () => {
      const repo = createCommunityConnectorRepository(mockUrl);
      const validSig = signConnector('test-connector');
      expect(verifySignature(repo, 'test-connector', validSig)).toBe(true);
    });

    it('should reject when signed with a different key than repo.publicKey', () => {
      const repo = createCommunityConnectorRepository(mockUrl);
      repo.publicKey = 'custom-key';
      const sigWithDefault = signConnector('test-connector');
      expect(verifySignature(repo, 'test-connector', sigWithDefault)).toBe(false);

      const sigWithCustom = signConnector('test-connector', 'custom-key');
      expect(verifySignature(repo, 'test-connector', sigWithCustom)).toBe(true);
    });
  });
});
