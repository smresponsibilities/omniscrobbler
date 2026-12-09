import { describe, expect, it } from 'vitest';
import { addCourse, addLesson, addLessonLinks, learning, resumeLesson } from './learning';
import { learningVideoKey, selectedLearningVideos, vimeoId } from './learning-selection';
describe('learning provider identity', () => {
  it('keeps Vimeo and YouTube identities separate and preserves old records', () => {
    const initial = addCourse(learning(undefined), 'Course', '');
    const id = initial.courses[0]!.id;
    const data = addLessonLinks(
      initial,
      id,
      'https://youtu.be/12345678901\nhttps://vimeo.com/12345678901',
    );
    expect(data.courses[0]!.lessons).toHaveLength(2);
    expect(selectedLearningVideos(data)).toEqual(
      new Set(['youtube:12345678901', 'vimeo:12345678901']),
    );
    expect(learningVideoKey('https://player.vimeo.com/video/12345678901')).toBe(
      'vimeo:12345678901',
    );
    expect(resumeLesson({ ...data.courses[0]!.lessons[1]!, position: 50 })).toBe(
      'https://vimeo.com/12345678901#t=50s',
    );
  });
  it('rejects private tokens and unsupported paths', () => {
    expect(vimeoId('https://vimeo.com/123? h=token'.replace(' ', ''))).toBeUndefined();
    expect(vimeoId('https://vimeo.com/123/private')).toBeUndefined();
    expect(vimeoId('https://vimeo.com.evil.test/123')).toBeUndefined();
    const initial = addCourse(learning(undefined), 'Course', '');
    expect(() =>
      addLesson(
        initial,
        initial.courses[0]!.id,
        'Private',
        'https://player.vimeo.com/video/123?h=secret',
      ),
    ).toThrow();
  });
});
