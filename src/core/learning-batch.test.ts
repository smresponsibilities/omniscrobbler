import { describe, expect, it } from 'vitest';
import { addCourse, addLessonLinks, learning } from './learning';
describe('bulk curated lesson links', () => {
  it('deduplicates and leaves the original unchanged on invalid input', () => {
    const data = addCourse(learning(undefined), 'Course', '');
    const id = data.courses[0]!.id;
    const url = 'https://youtu.be/abcdefghijk';
    const next = addLessonLinks(data, id, url + '\n' + url);
    expect(next.courses[0]?.lessons).toHaveLength(1);
    expect(() => addLessonLinks(next, id, url + '\nhttps://evil.test')).toThrow();
    expect(next.courses[0]?.lessons).toHaveLength(1);
  });
});
