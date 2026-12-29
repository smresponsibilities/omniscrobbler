import { describe, expect, it } from 'vitest';
import { MESSAGES, applyDocumentLocale, localeFromLanguage, messageKeys, translate } from './i18n';

describe('interface localization', () => {
  it('maps supported language tags and falls back to English', () => {
    expect(localeFromLanguage('es')).toBe('es');
    expect(localeFromLanguage('es-MX')).toBe('es');
    expect(localeFromLanguage('ES_es')).toBe('es');
    expect(localeFromLanguage('en-GB')).toBe('en');
    expect(localeFromLanguage('fr-FR')).toBe('en');
    expect(localeFromLanguage(undefined)).toBe('en');
    expect(localeFromLanguage('')).toBe('en');
  });

  it('keeps every catalog key present and translates with fallback and interpolation', () => {
    const keys = messageKeys();
    expect(keys.length).toBeGreaterThan(8);
    for (const key of keys) {
      expect(typeof MESSAGES.en[key]).toBe('string');
      expect(MESSAGES.en[key].length).toBeGreaterThan(0);
      expect(typeof MESSAGES.es[key]).toBe('string');
      expect(MESSAGES.es[key].length).toBeGreaterThan(0);
    }
    expect(translate('es', 'tab.library')).toBe('Biblioteca');
    expect(translate('en', 'tab.library')).toBe('Library');
    expect(translate('fr' as never, 'tab.library')).toBe('Library');
    expect(translate('en', 'missing.key' as never)).toBe('missing.key');
    expect(translate('es', 'tabs.count', { count: 8 })).toBe('8 secciones');
  });

  it('sets document language and direction without changing English text', () => {
    const doc = { documentElement: { lang: 'en', dir: 'ltr' } } as unknown as Document;
    applyDocumentLocale('es', doc);
    expect(doc.documentElement.lang).toBe('es');
    expect(doc.documentElement.dir).toBe('ltr');
    applyDocumentLocale('en', doc);
    expect(doc.documentElement.lang).toBe('en');
    expect(translate('en', 'skip.link')).toBe('Skip to settings content');
    expect(translate('en', 'tabs.label')).toBe('Settings sections');
  });
});
