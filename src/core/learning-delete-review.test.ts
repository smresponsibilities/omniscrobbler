import { describe, expect, it } from 'vitest';
import {
  deleteReviewedLearning,
  LearningDeletionChanged,
  reviewLearningDeletion,
  type Course,
  type Learning,
  type Lesson,
} from './learning';
import type { TrackerSession } from '../types';

function lesson(id: string): Lesson {
  return {
    id,
    title: id,
    videoId: 'abcdefghijk',
    manualDone: false,
    observedDone: false,
    position: 10,
    duration: 300,
  };
}
function data(): Learning {
  return {
    version: 1,
    courses: [
      { id: 'a', title: 'Course a', lessons: [lesson('one'), lesson('two')] },
      { id: 'b', title: 'Course b', lessons: [lesson('three')] },
    ],
  };
}
function replaceCourse(value: Learning, next: Course): Learning {
  return {
    ...value,
    courses: value.courses.map((course) => (course.id === next.id ? next : course)),
  };
}
function replaceLesson(course: Course, next: Lesson): Course {
  return { ...course, lessons: course.lessons.map((item) => (item.id === next.id ? next : item)) };
}

describe('Learning deletion review', () => {
  it('rejects newer completion, position, saved source and missing lesson, then allows explicit fresh review', () => {
    const original = data();
    const [course, independent] = original.courses as [Course, Course];
    const first = course.lessons[0]!;
    const review = reviewLearningDeletion(course, first);
    for (const next of [
      replaceLesson(course, { ...first, manualDone: true }),
      replaceLesson(course, { ...first, observedDone: true, position: 50 }),
      replaceLesson(course, { ...first, videoId: 'zzzzzzzzzzz' }),
      { ...course, lessons: [course.lessons[1]!] },
    ])
      expect(() => deleteReviewedLearning(replaceCourse(original, next), review)).toThrow(
        LearningDeletionChanged,
      );
    const updated = replaceLesson(course, { ...first, manualDone: true });
    expect(
      deleteReviewedLearning(
        replaceCourse(original, updated),
        reviewLearningDeletion(updated, updated.lessons[0]),
      ),
    ).toEqual({ version: 1, courses: [{ ...course, lessons: [course.lessons[1]!] }, independent] });
  });

  it('permits a sibling edit during precise removal but not even a same-ID course rename', () => {
    const original = data();
    const course = original.courses[0]!;
    const review = reviewLearningDeletion(course, course.lessons[0]);
    const sibling = { ...course.lessons[1]!, position: 90 };
    const updated = replaceLesson(course, sibling);
    expect(
      deleteReviewedLearning(replaceCourse(original, updated), review).courses[0]!.lessons,
    ).toEqual([sibling]);
    expect(() =>
      deleteReviewedLearning(
        replaceCourse(original, { ...course, title: 'Other course identity' }),
        review,
      ),
    ).toThrow(LearningDeletionChanged);
  });

  it('requires the exact reviewed course and ordered lessons, not every other course', () => {
    const original = data(),
      [course, independent] = original.courses as [Course, Course];
    const review = reviewLearningDeletion(course);
    const added = { ...course, lessons: [...course.lessons, lesson('new')] };
    for (const updated of [
      added,
      { ...course, lessons: [...course.lessons].reverse() },
      replaceLesson(course, { ...course.lessons[0]!, manualDone: true }),
    ])
      expect(() => deleteReviewedLearning(replaceCourse(original, updated), review)).toThrow(
        LearningDeletionChanged,
      );
    const independentUpdate = { ...independent, title: 'New unrelated course title' };
    expect(
      deleteReviewedLearning(replaceCourse(original, independentUpdate), review).courses,
    ).toEqual([independentUpdate]);
    expect(
      deleteReviewedLearning(replaceCourse(original, added), reviewLearningDeletion(added)).courses,
    ).toEqual([independent]);
  });

  it('protects same-position watched coverage without treating a no-op heartbeat as new evidence', () => {
    const original = data(),
      course = original.courses[0]!;
    const session: TrackerSession = {
      connectorId: 'youtube',
      kind: 'movie',
      url: 'https://www.youtube.com/watch?v=abcdefghijk',
      rawTitle: 'Fixture',
      bestProgress: 0.1,
      startedAt: 10,
      lastSeenAt: 50,
      scrobbled: false,
      watchedSeconds: 5,
      observedIntervals: [[1, 6]],
    };
    const first = { ...course.lessons[0]!, occurrence: 'same', session };
    const current = replaceLesson(course, first);
    const review = reviewLearningDeletion(current, first);
    const peer = {
      ...first,
      session: {
        ...session,
        lastSeenAt: 60,
        watchedSeconds: 6,
        observedIntervals: [[1, 7]] as [number, number][],
      },
    };
    expect(() =>
      deleteReviewedLearning(replaceCourse(original, replaceLesson(current, peer)), review),
    ).toThrow(LearningDeletionChanged);
    const noOp = { ...first, session: { ...session, lastSeenAt: 61, lastPaused: true } };
    expect(
      deleteReviewedLearning(replaceCourse(original, replaceLesson(current, noOp)), review)
        .courses[0]!.lessons,
    ).toEqual([course.lessons[1]!]);
  });
});
