import type { MediaState, TrackerSession } from '../types';
import { get, set, withStorageLock } from './storage';
import { step, getThresholds } from './tracker';

import {
  LEARNING_KEY,
  youtubeId,
  vimeoId,
  learningVideoKey,
  lessonKey,
} from './learning-selection';
import { loadSitePolicies, policyFor, restrictThresholds } from './site-policy';
export { LEARNING_KEY, youtubeId } from './learning-selection';
const LOCK = 'learning-route';
const LIMIT = 1024 * 1024;

export interface Lesson {
  id: string;
  title: string;
  videoId?: string;
  vimeoId?: string;
  manualDone: boolean;
  observedDone: boolean;
  position: number;
  duration?: number;
  occurrence?: string;
  session?: TrackerSession;
}

export interface Course {
  id: string;
  title: string;
  playlistId?: string;
  lessons: Lesson[];
}

export interface Learning {
  version: 1;
  courses: Course[];
}

const boundedTitle = (value: string) => {
  const title = value.trim();
  if (!title || title.length > 200) throw new Error('Title must contain 1–200 characters.');
  return title;
};

export function learning(raw: unknown): Learning {
  if (raw === undefined || raw === null) return { version: 1, courses: [] };
  const value = raw as Learning;
  if (
    value.version !== 1 ||
    !Array.isArray(value.courses) ||
    value.courses.length > 50 ||
    value.courses.some(
      (course) =>
        !course ||
        typeof course.id !== 'string' ||
        typeof course.title !== 'string' ||
        (course.playlistId !== undefined && !/^[A-Za-z0-9_-]{10,100}$/.test(course.playlistId)) ||
        !Array.isArray(course.lessons) ||
        course.lessons.length > 250 ||
        course.lessons.some(
          (lesson) =>
            !lesson ||
            typeof lesson.id !== 'string' ||
            typeof lesson.title !== 'string' ||
            (lesson.videoId !== undefined &&
              (typeof lesson.videoId !== 'string' ||
                !/^[A-Za-z0-9_-]{11}$/.test(lesson.videoId))) ||
            (lesson.vimeoId !== undefined &&
              (typeof lesson.vimeoId !== 'string' ||
                !/^\d{1,15}$/.test(lesson.vimeoId) ||
                lesson.videoId !== undefined)) ||
            typeof lesson.manualDone !== 'boolean' ||
            typeof lesson.observedDone !== 'boolean' ||
            !Number.isFinite(lesson.position) ||
            lesson.position < 0,
        ),
    )
  ) {
    throw new Error('Unsupported learning data. Preserve the existing data.');
  }
  return value;
}

export function addCourse(data: Learning, title: string, playlistUrl: string): Learning {
  const playlistId = playlistUrl.trim() ? youtubeId(playlistUrl.trim(), 'playlist') : undefined;
  if (playlistUrl.trim() && !playlistId) throw new Error('Use a valid YouTube playlist URL.');
  if (data.courses.length >= 50) throw new Error('At most 50 courses.');
  return {
    ...data,
    courses: [
      ...data.courses,
      { id: crypto.randomUUID(), title: boundedTitle(title), playlistId, lessons: [] },
    ],
  };
}

export function addLesson(data: Learning, courseId: string, title: string, url: string): Learning {
  const videoId = url.trim() ? youtubeId(url.trim(), 'video') : undefined;
  const vimeo = url.trim() ? vimeoId(url.trim()) : undefined;
  if (url.trim() && !videoId && !vimeo)
    throw new Error('Use an exact public YouTube or Vimeo video URL, or leave it blank.');
  return editCourse(data, courseId, (course) => {
    if (course.lessons.length >= 250) throw new Error('At most 250 lessons per course.');
    const key = lessonKey({ videoId, vimeoId: vimeo });
    if (key && course.lessons.some((lesson) => lessonKey(lesson) === key)) {
      throw new Error('This video is already in the course.');
    }
    return {
      ...course,
      lessons: [
        ...course.lessons,
        {
          id: crypto.randomUUID(),
          title: boundedTitle(title),
          videoId,
          vimeoId: vimeo,
          manualDone: false,
          observedDone: false,
          position: 0,
        },
      ],
    };
  });
}

export function addLessonLinks(data: Learning, courseId: string, raw: string): Learning {
  if (raw.length > 64 * 1024) throw new Error('Paste at most 64 KiB of links.');
  const links = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (links.length > 250) throw new Error('At most 250 links.');
  return editCourse(data, courseId, (course) => {
    const seen = new Set(course.lessons.map(lessonKey));
    const lessons = [...course.lessons];
    for (const link of links) {
      const key = learningVideoKey(link);
      if (!key) throw new Error('One or more links are invalid. No lessons added.');
      if (seen.has(key)) continue;
      if (lessons.length >= 250) throw new Error('At most 250 lessons per course.');
      seen.add(key);
      lessons.push({
        id: crypto.randomUUID(),
        title: 'Video ' + key,
        videoId: youtubeId(link, 'video'),
        vimeoId: vimeoId(link),
        manualDone: false,
        observedDone: false,
        position: 0,
      });
    }
    return { ...course, lessons };
  });
}

export function editCourse(data: Learning, id: string, edit: (course: Course) => Course): Learning {
  if (!data.courses.some((course) => course.id === id)) throw new Error('Course no longer exists.');
  return {
    ...data,
    courses: data.courses.map((course) => (course.id === id ? edit(course) : course)),
  };
}

export function editLesson(
  data: Learning,
  courseId: string,
  id: string,
  edit: (lesson: Lesson) => Lesson,
): Learning {
  return editCourse(data, courseId, (course) => {
    if (!course.lessons.some((lesson) => lesson.id === id))
      throw new Error('Lesson no longer exists.');
    return {
      ...course,
      lessons: course.lessons.map((lesson) => (lesson.id === id ? edit(lesson) : lesson)),
    };
  });
}

export function moveLesson(data: Learning, courseId: string, id: string, offset: -1 | 1): Learning {
  return editCourse(data, courseId, (course) => {
    const lessons = [...course.lessons];
    const index = lessons.findIndex((lesson) => lesson.id === id);
    const target = index + offset;
    if (index < 0 || target < 0 || target >= lessons.length) return course;
    const [lesson] = lessons.splice(index, 1);
    if (lesson) lessons.splice(target, 0, lesson);
    return { ...course, lessons };
  });
}

export interface ReviewedLearningDeletion {
  courseId: string;
  lessonId?: string;
  witness: string;
}

export class LearningDeletionChanged extends Error {
  constructor() {
    super(
      'The course or lesson changed before deletion. Nothing was deleted. Review the current Learning data before trying again.',
    );
  }
}

function lessonDeletionEvidence(lesson: Readonly<Lesson>) {
  const {
    id,
    title,
    videoId,
    vimeoId,
    manualDone,
    observedDone,
    position,
    duration,
    occurrence,
    session,
  } = lesson;
  // Include durable progress and playback coverage, but not a no-op heartbeat timestamp.
  const playback = session && [
    session.startedAt,
    session.occurrenceId,
    session.bestProgress,
    session.scrobbled,
    session.cancelled,
    session.watchedSeconds,
    session.observedIntervals,
  ];
  return [
    id,
    title,
    videoId,
    vimeoId,
    manualDone,
    observedDone,
    position,
    duration,
    occurrence,
    playback,
  ];
}

/** Capture the visible course/lesson and its local evidence before asking for confirmation. */
export function reviewLearningDeletion(
  course: Readonly<Course>,
  lesson?: Readonly<Lesson>,
): ReviewedLearningDeletion {
  return {
    courseId: course.id,
    ...(lesson && { lessonId: lesson.id }),
    witness: JSON.stringify([
      course.title,
      course.playlistId,
      lesson ? lessonDeletionEvidence(lesson) : course.lessons.map(lessonDeletionEvidence),
    ]),
  };
}

/** Run only inside changeLearning, which serializes confirmation with new local playback and edits. */
export function deleteReviewedLearning(
  data: Learning,
  reviewed: ReviewedLearningDeletion,
): Learning {
  const course = data.courses.find((item) => item.id === reviewed.courseId);
  const lesson =
    reviewed.lessonId === undefined
      ? undefined
      : course?.lessons.find((item) => item.id === reviewed.lessonId);
  if (
    !course ||
    (reviewed.lessonId !== undefined && !lesson) ||
    reviewLearningDeletion(course, lesson).witness !== reviewed.witness
  )
    throw new LearningDeletionChanged();
  return lesson
    ? editCourse(data, course.id, (current) => ({
        ...current,
        lessons: current.lessons.filter((item) => item.id !== lesson.id),
      }))
    : { ...data, courses: data.courses.filter((item) => item.id !== course.id) };
}

export async function readLearning(): Promise<Learning> {
  return learning(await get(LEARNING_KEY));
}

export async function changeLearning(edit: (data: Learning) => Learning): Promise<void> {
  await withStorageLock(LOCK, () => writeLearning(edit));
}

async function writeLearning(
  edit: (data: Learning) => Learning,
  canCapture?: () => Promise<boolean>,
): Promise<void> {
  await withStorageLock(LEARNING_KEY, async () => {
    const next = edit(learning(await get(LEARNING_KEY)));
    if (new TextEncoder().encode(JSON.stringify(next)).length > LIMIT) {
      throw new Error('Learning storage limit reached. Export and remove old courses.');
    }
    if (!canCapture || (await canCapture())) await set(LEARNING_KEY, next);
  });
}

export function resumeLesson(lesson: Lesson): string | undefined {
  if (lesson.vimeoId) {
    const url = new URL('https://vimeo.com/' + lesson.vimeoId);
    if (lesson.position > 0) url.hash = 't=' + Math.floor(lesson.position) + 's';
    return url.href;
  }
  if (!lesson.videoId) return undefined;
  const url = new URL('https://www.youtube.com/watch');
  url.searchParams.set('v', lesson.videoId);
  if (lesson.position > 0) url.searchParams.set('t', String(Math.floor(lesson.position)));
  return url.href;
}

export function learningExport(data: Learning) {
  return {
    version: 1,
    provenance: 'local-learning',
    courses: data.courses.map((course) => ({
      id: course.id,
      title: course.title,
      playlistId: course.playlistId,
      lessons: course.lessons.map(
        ({ id, title, videoId, vimeoId, manualDone, observedDone, position, duration }) => ({
          id,
          title,
          videoId,
          vimeoId,
          manualDone,
          observedDone,
          position,
          duration,
        }),
      ),
    })),
  };
}

/** Pure, local-only evidence. Do not treat seeks, manual completion or live video as observed completion. */
export function observeLesson(
  lesson: Lesson,
  state: MediaState,
  occurrence: string,
  thresholds: Awaited<ReturnType<typeof getThresholds>>,
): Lesson {
  if (state.kind !== 'movie' || state.live || !state.duration || !Number.isFinite(state.duration))
    return lesson;
  const previous = lesson.occurrence === occurrence ? lesson.session : undefined;
  if (previous && state.capturedAt <= previous.lastSeenAt) return lesson;
  const normalized = {
    ...state,
    url: lesson.vimeoId
      ? 'https://vimeo.com/' + lesson.vimeoId
      : 'https://www.youtube.com/watch?v=' + lesson.videoId,
    rawTitle: lesson.title,
  };
  const result = step(previous, normalized, thresholds);
  if (!result.session) return lesson;
  // Bound persisted interval fragmentation; refuse to manufacture completion from a truncated history.
  if ((result.session.observedIntervals?.length ?? 0) > 512) return lesson;
  return {
    ...lesson,
    occurrence,
    session: result.session,
    position: Math.min(state.duration, Math.max(0, state.position ?? 0)),
    duration: state.duration,
    observedDone: lesson.observedDone || !!result.event,
  };
}

/** A selected lesson is consumed by this route, never passed to the film/anime queue. */
export async function routeLearning(
  state: MediaState,
  occurrence: string | undefined,
  canCapture?: () => Promise<boolean>,
): Promise<boolean> {
  const key = learningVideoKey(state.url);
  if (!key) return false;
  let routed = false;
  await withStorageLock(LOCK, async () => {
    const data = await readLearning();
    routed = data.courses.some((course) =>
      course.lessons.some((lesson) => lessonKey(lesson) === key),
    );
    if (!routed || !occurrence || (canCapture && !(await canCapture()))) return;
    const thresholds = restrictThresholds(
      await getThresholds(),
      policyFor(state.url, await loadSitePolicies()),
    );
    await writeLearning(
      (current) => ({
        ...current,
        courses: current.courses.map((course) => ({
          ...course,
          lessons: course.lessons.map((lesson) =>
            lessonKey(lesson) === key
              ? observeLesson(lesson, state, occurrence, thresholds)
              : lesson,
          ),
        })),
      }),
      canCapture,
    );
  });
  return routed;
}
