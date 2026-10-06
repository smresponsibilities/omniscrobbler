/**
 * Player templates for detecting standard web players on dynamic domains.
 * Used by the dynamic connector to extract media info from embedded players.
 */

export interface PlayerTemplate {
  name: string;
  containerSelector: string;
  titleSelector?: string;
  iframeSelector?: string;
  videoSelector?: string;
}

// Standard web player templates
export const PLAYER_TEMPLATES: PlayerTemplate[] = [
  {
    name: 'JWPlayer',
    containerSelector: '#jwplayer-container',
    titleSelector: '.jwplayer-title',
    iframeSelector: '.jwplayer-player iframe',
  },
  {
    name: 'Vidcloud',
    containerSelector: '#vidcloud-player',
    titleSelector: '.vidcloud-title',
  },
  {
    name: 'Custom HTML5 Player',
    containerSelector: 'video',
    videoSelector: 'video',
  },
];

// SEO metadata extraction patterns
export const SEO_PATTERNS = {
  jsonLd: /<script[^>]*type=["']application\/ld\+json["'][^>]*>(.*?)<\/script>/is,
  ogTitle: /property=["']og:title["'][^>]*content=["']([^"']+)["']/i,
  title: /<title>(.*?)<\/title>/i,
};

/**
 * Find a player template that matches the current page DOM.
 * Returns the template and extracted title, or null if no player is found.
 */
export function detectPlayer(html: string): PlayerTemplate | null {
  for (const template of PLAYER_TEMPLATES) {
    if (template.containerSelector && html.includes(template.containerSelector)) {
      return template;
    }
    if (template.videoSelector && html.includes(template.videoSelector)) {
      return template;
    }
  }
  return null;
}

/**
 * Extract the title from HTML using the given player template.
 */
export function extractPlayerTitle(html: string, template: PlayerTemplate): string | null {
  if (!template.titleSelector) return null;
  const regex = new RegExp(
    `${template.titleSelector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^>]*>(.*?)<`,
    'i',
  );
  const match = html.match(regex);
  return match?.[1] ? match[1].trim() : null;
}

export default PLAYER_TEMPLATES;
