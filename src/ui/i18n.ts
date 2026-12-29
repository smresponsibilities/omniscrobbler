export type Locale = 'en' | 'es';

type MessageKey =
  | 'tabs.label'
  | 'tabs.count'
  | 'skip.link'
  | 'tab.sites'
  | 'tab.history'
  | 'tab.library'
  | 'tab.learning'
  | 'tab.journal'
  | 'tab.stats'
  | 'tab.accounts'
  | 'tab.preferences'
  | 'popup.sections'
  | 'popup.settings';

export const MESSAGES: Record<Locale, Record<MessageKey, string>> = {
  en: {
    'tabs.label': 'Settings sections',
    'tabs.count': '{count} sections',
    'skip.link': 'Skip to settings content',
    'tab.sites': 'Sites',
    'tab.history': 'History',
    'tab.library': 'Library',
    'tab.learning': 'Learning',
    'tab.journal': 'Journal',
    'tab.stats': 'Stats',
    'tab.accounts': 'Accounts',
    'tab.preferences': 'Preferences',
    'popup.sections': 'Popup sections',
    'popup.settings': 'Open settings',
  },
  es: {
    'tabs.label': 'Secciones de ajustes',
    'tabs.count': '{count} secciones',
    'skip.link': 'Ir al contenido de ajustes',
    'tab.sites': 'Sitios',
    'tab.history': 'Historial',
    'tab.library': 'Biblioteca',
    'tab.learning': 'Aprendizaje',
    'tab.journal': 'Diario',
    'tab.stats': 'Estadísticas',
    'tab.accounts': 'Cuentas',
    'tab.preferences': 'Preferencias',
    'popup.sections': 'Secciones de la ventana',
    'popup.settings': 'Abrir ajustes',
  },
};

export function localeFromLanguage(language: string | undefined): Locale {
  if (typeof language !== 'string') return 'en';
  const primary = language.trim().toLowerCase().split(/[-_]/)[0];
  return primary === 'es' ? 'es' : 'en';
}

export function messageKeys(): MessageKey[] {
  return Object.keys(MESSAGES.en) as MessageKey[];
}

export function translate(
  locale: Locale,
  key: MessageKey,
  vars?: Record<string, string | number>,
): string {
  const catalog = MESSAGES[locale] ?? MESSAGES.en;
  const template = catalog[key] ?? MESSAGES.en[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}

/** Keep document language and direction aligned with the active interface locale. */
export function applyDocumentLocale(locale: Locale, doc?: Document): void {
  const target = doc ?? (typeof document === 'undefined' ? undefined : document);
  if (!target?.documentElement) return;
  target.documentElement.lang = locale;
  target.documentElement.dir = 'ltr';
}
