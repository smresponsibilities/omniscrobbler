import { describe, expect, it } from 'vitest';
import {
  addCourse,
  addLesson,
  learning,
  learningExport,
  moveLesson,
  observeLesson,
  youtubeId,
} from './learning';
import { DEFAULT_THRESHOLDS } from './tracker';
import type { MediaState } from '../types';

describe('local learning pilot', () => {
  it('rejects spoofed URLs and discards unrelated query parameters', () => {
    expect(youtubeId('https://www.youtube.com/watch?v=abcdefghijk&secret=token', 'video')).toBe(
      'abcdefghijk',
    );
    expect(youtubeId('https://youtube.com.evil.test/watch?v=abcdefghijk', 'video')).toBeUndefined();
    expect(
      youtubeId('https://www.youtube.com/watch?v=abcdefghijk&v=12345678901', 'video'),
    ).toBeUndefined();
  });
  it('keeps lesson identity through reorder and rejects duplicates within a course', () => {
    let data = addCourse(learning(undefined), 'Course', '');
    const id = data.courses[0]!.id;
    data = addLesson(data, id, 'First', 'https://youtu.be/abcdefghijk');
    data = addLesson(data, id, 'Second', '');
    const first = data.courses[0]!.lessons[0]!;
    expect(() => addLesson(data, id, 'Duplicate', 'https://youtu.be/abcdefghijk')).toThrow();
    expect(moveLesson(data, id, first.id, 1).courses[0]!.lessons[1]?.id).toBe(first.id);
  });
  it('distinguishes a seek from observed completion and strips session evidence from export', () => {
    let data = addCourse(learning(undefined), 'Course', '');
    data = addLesson(data, data.courses[0]!.id, 'Lesson', 'https://youtu.be/abcdefghijk');
    let lesson = data.courses[0]!.lessons[0]!;
    const state: MediaState = {
      connectorId: 'youtube',
      kind: 'movie',
      rawTitle: 'Lesson',
      url: 'https://www.youtube.com/watch?v=abcdefghijk&private=token',
      duration: 100,
      position: 0,
      progress: 0,
      paused: false,
      capturedAt: 1000,
    };
    lesson = observeLesson(lesson, state, 'one', DEFAULT_THRESHOLDS);
    lesson = observeLesson(
      lesson,
      { ...state, position: 95, progress: 0.95, capturedAt: 11000 },
      'one',
      DEFAULT_THRESHOLDS,
    );
    expect(lesson.observedDone).toBe(false);
    for (let n = 1; n <= 9; n++) {
      lesson = observeLesson(
        lesson,
        { ...state, position: n * 10, progress: n / 10, capturedAt: 20000 + n * 10000 },
        'two',
        DEFAULT_THRESHOLDS,
      );
    }
    expect(lesson.observedDone).toBe(true);
    data.courses[0]!.lessons[0] = lesson;
    const exported = JSON.stringify(learningExport(data));
    expect(exported).not.toContain('private');
    expect(exported).not.toContain('observedIntervals');
  });
});
