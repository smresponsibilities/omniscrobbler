import { describe, expect, it } from 'vitest';
import { notificationModeFromSettings } from './notification-mode';

describe('notificationModeFromSettings', () => {
  it('preserves the default for old and invalid settings', () => {
    for (const settings of [undefined, null, {}, { notificationMode: 'invalid' }]) {
      expect(notificationModeFromSettings(settings)).toBe('all');
    }
  });

  it('recognizes the explicit completion-only preference', () => {
    expect(notificationModeFromSettings({ notificationMode: 'completion-only' })).toBe(
      'completion-only',
    );
    expect(notificationModeFromSettings({ notificationMode: 'all' })).toBe('all');
  });
});
