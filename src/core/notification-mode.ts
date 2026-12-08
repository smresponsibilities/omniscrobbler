export type NotificationMode = 'all' | 'completion-only';

/** Keep the existing notification behaviour for old or malformed settings. */
export function notificationModeFromSettings(settings: unknown): NotificationMode {
  if (
    typeof settings === 'object' &&
    settings !== null &&
    'notificationMode' in settings &&
    settings.notificationMode === 'completion-only'
  ) {
    return 'completion-only';
  }
  return 'all';
}
