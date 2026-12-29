<script lang="ts">
import { onMount } from 'svelte';
import PlaylistPreview from './PlaylistPreview.svelte';
import { playlistLinks } from '../../core/playlist-import';
import {
  addCourse,
  addLesson,
  addLessonLinks,
  changeLearning,
  deleteReviewedLearning,
  editLesson,
  learningExport,
  moveLesson,
  readLearning,
  reviewLearningDeletion,
  LearningDeletionChanged,
  resumeLesson,
  LEARNING_KEY,
  type Course,
  type Learning,
  type Lesson,
} from '../../core/learning';
import { onLocalChange } from '../../core/storage';

interface KeptLessonDraft {
  courseId: string;
  courseTitle: string;
  lessonTitle: string;
  lessonUrl: string;
  links: string;
}

let keptDrafts = $state.raw<KeptLessonDraft[]>([]);
let data = $state<Learning>({ version: 1, courses: [] });
let selected = $state('');
let title = $state('');
let playlist = $state('');
let lessonTitle = $state('');
let lessonUrl = $state('');
let links = $state('');
let playlistPreview = $state('');
let previewRevision = 0;
let busy = $state(true);
let error = $state('');
let note = $state('');
let generation = 0;
let writing = false;
let disposed = false;
const course = $derived(data.courses.find((item) => item.id === selected));
const hasOpenDraft = $derived(!!(lessonTitle || lessonUrl || links));
const done = $derived(
  course?.lessons.filter((lesson) => lesson.manualDone || lesson.observedDone).length ?? 0,
);

function resetCourseDraft() {
  ++previewRevision;
  lessonTitle = '';
  lessonUrl = '';
  links = '';
  playlistPreview = '';
}

function keepCourseDraft(courseId: string, courseTitle: string) {
  if (!hasOpenDraft) return;
  const kept = { courseId, courseTitle, lessonTitle, lessonUrl, links };
  // More than one course can disappear while Options stays open. Do not overwrite a kept draft.
  keptDrafts = [...keptDrafts, kept];
}

function useKeptDraft(kept: KeptLessonDraft) {
  if (busy || !course || hasOpenDraft) return;
  ++previewRevision;
  lessonTitle = kept.lessonTitle;
  lessonUrl = kept.lessonUrl;
  links = kept.links;
  playlistPreview = '';
  keptDrafts = keptDrafts.filter((item) => item !== kept);
  error = '';
  note = 'Draft loaded into the selected course. Nothing was saved.';
}

async function refresh() {
  const version = ++generation;
  try {
    const result = await readLearning();
    if (disposed || version !== generation) return;
    const displayed = data.courses.find((item) => item.id === selected);
    if (!result.courses.some((item) => item.id === selected)) {
      if (displayed) keepCourseDraft(displayed.id, displayed.title);
      resetCourseDraft();
      // An orphaned draft stays separate from every remaining course until an explicit transfer.
      selected = keptDrafts.length ? '' : (result.courses[0]?.id ?? '');
    }
    data = result;
  } catch {
    if (!disposed && version === generation) error = 'Unable to read learning data.';
  } finally {
    if (!disposed && version === generation && !writing) busy = false;
  }
}
onMount(() => {
  void refresh();
  const off = onLocalChange(
    () => void refresh(),
    (key) => key === LEARNING_KEY,
  );
  return () => {
    disposed = true;
    off();
  };
});

async function run(edit: (value: Learning, courseId: string) => Learning, message: string) {
  if (writing) return;
  const courseId = selected;
  writing = true;
  busy = true;
  error = '';
  note = '';
  try {
    await changeLearning((value) => edit(value, courseId));
    await refresh();
    if (!error) note = message;
  } catch (cause) {
    if (cause instanceof LearningDeletionChanged) await refresh();
    error = cause instanceof Error ? cause.message : 'Unable to save.';
  } finally {
    writing = false;
    busy = false;
  }
}
function confirmDeletion(target: Course | undefined, lesson?: Lesson) {
  if (!target || writing || busy) return;
  const reviewed = reviewLearningDeletion(target, lesson);
  const confirmation = lesson
    ? 'Remove this lesson and its local learning evidence?'
    : 'Delete this course and its lessons? Existing scrobble history is unchanged.';
  if (!window.confirm(confirmation)) return;
  void run(
    (value) => deleteReviewedLearning(value, reviewed),
    lesson ? 'Lesson removed.' : 'Course deleted.',
  );
}

async function create(event: SubmitEvent) {
  event.preventDefault();
  const name = title;
  const url = playlist;
  await run((value) => addCourse(value, name, url), 'Course saved locally.');
}
async function lesson(event: SubmitEvent) {
  event.preventDefault();
  const name = lessonTitle;
  const url = lessonUrl;
  await run((value, id) => addLesson(value, id, name, url), 'Lesson added.');
}
function importLinks() {
  const raw = links;
  void run((value, id) => addLessonLinks(value, id, raw), 'Lesson links added.');
}
async function readPlaylist(file?: File) {
  const version = ++previewRevision;
  const courseId = selected;
  playlistPreview = '';
  if (!file) return;
  try {
    if (file.size > 128 * 1024) throw new Error('Playlist file exceeds 128 KiB.');
    const result = playlistLinks(await file.text());
    if (disposed || version !== previewRevision || selected !== courseId) return;
    links = result.links;
    playlistPreview =
      result.unique +
      ' unique video links; ' +
      result.duplicates +
      ' repeated IDs skipped. Review and press Add links.';
  } catch (cause) {
    if (version === previewRevision && !disposed && selected === courseId)
      playlistPreview = cause instanceof Error ? cause.message : 'Unable to read playlist.';
  }
}
function download() {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(learningExport(data), null, 2)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = 'omniscrobbler-learning.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
</script>

<section class="card stack">
  <h2>Learning · local pilot</h2>
  <p class="muted">
    Create a course and explicitly add its YouTube/Vimeo videos or manual lessons. Playlist links
    are bookmarks, not automatically fetched. Selected videos are tracked locally instead of being
    sent to film or anime trackers. Existing history and queued deliveries are unchanged. Enable the
    respective site in Sites to observe playback.
  </p>
  <form class="stack" onsubmit={create}>
    <label class="field"
      >Course title <input type="text" bind:value={title} maxlength="200" required /></label
    >
    <label class="field"
      >YouTube playlist URL (optional) <input type="url" bind:value={playlist} /></label
    >
    <button class="primary" disabled={busy} type="submit">Create course</button>
  </form>
  {#if data.courses.length}
    <label class="field"
      >Course <select
        aria-label="Course"
        bind:value={selected}
        disabled={busy}
        onchange={resetCourseDraft}
      >
        {#if !selected}<option value="" disabled>Choose a course</option>{/if}
        {#each data.courses as item (item.id)}<option value={item.id}>{item.title}</option>{/each}
      </select></label
    >
    <button disabled={busy} onclick={download}>Export learning JSON</button>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if note}<p role="status">{note}</p>{/if}
</section>

{#if keptDrafts.length}
  <section class="card stack kept-drafts" aria-labelledby="kept-learning-drafts">
    <h2 id="kept-learning-drafts">Kept lesson drafts</h2>
    <p role="status">
      The original course no longer exists. Nothing was saved to another course. These drafts stay
      here while Learning is open.
    </p>
    <p class="muted">
      {#if !course}
        Choose or create a replacement course, then use the kept draft.
      {:else if hasOpenDraft}
        Save or clear the selected course's own edits before loading a kept draft.
      {:else}
        Selected destination: {course.title}. You can review the draft again before saving it.
      {/if}
    </p>
    {#each keptDrafts as kept (kept)}
      <article class="stack">
        <h3>Draft for {kept.courseTitle}</h3>
        {#if kept.lessonTitle}
          <label class="field">Kept lesson title <input readonly value={kept.lessonTitle} /></label>
        {/if}
        {#if kept.lessonUrl}
          <label class="field">Kept lesson URL <input readonly value={kept.lessonUrl} /></label>
        {/if}
        {#if kept.links}
          <label class="field"
            >Kept lesson links <textarea readonly rows="4" value={kept.links}></textarea></label
          >
        {/if}
        <div class="actions">
          <button disabled={busy || !course || hasOpenDraft} onclick={() => useKeptDraft(kept)}
            >Use draft in selected course</button
          >
          <button
            class="ghost"
            disabled={busy}
            onclick={() => {
              keptDrafts = keptDrafts.filter((item) => item !== kept);
              if (!selected && !keptDrafts.length) selected = data.courses[0]?.id ?? '';
            }}>Discard kept draft</button
          >
        </div>
      </article>
    {/each}
  </section>
{/if}

<PlaylistPreview />

{#if course}
  {#key course.id}
    <section class="card stack">
      <h2>{course.title}</h2>
      <p>{done} / {course.lessons.length} lessons marked complete</p>
      {#if course.playlistId}<a
          href={'https://www.youtube.com/playlist?list=' + course.playlistId}
          target="_blank"
          rel="noopener noreferrer">Open chosen playlist</a
        >{/if}
      <form class="stack" onsubmit={lesson}>
        <p class="muted">
          Public Vimeo video links are also accepted; private links with access tokens are not
          supported.
        </p>
        <label class="field"
          >Lesson title <input
            type="text"
            bind:value={lessonTitle}
            maxlength="200"
            required
          /></label
        >
        <label class="field"
          >YouTube video URL (optional) <input type="url" bind:value={lessonUrl} /></label
        >
        <button class="primary" disabled={busy} type="submit">Add lesson</button>
      </form>
      <details>
        <summary>Add multiple lesson links</summary>
        <label class="field"
          >YouTube playlist videos CSV (optional)<input
            type="file"
            accept=".csv,text/csv"
            disabled={busy}
            onchange={(event) => void readPlaylist(event.currentTarget.files?.[0])}
          /></label
        >
        {#if playlistPreview}<p role="status">{playlistPreview}</p>{/if}
        <p class="muted">
          Paste one public YouTube or Vimeo URL per line. Duplicates are skipped; invalid links
          reject the whole batch.
        </p>
        <label class="field"
          >Lesson links <textarea
            bind:value={links}
            maxlength="65536"
            rows="5"
            oninput={() => {
              ++previewRevision;
              playlistPreview = '';
            }}></textarea></label
        >
        <button disabled={busy || !links.trim()} onclick={importLinks}>Add links</button>
      </details>
      {#each course.lessons as item, i (item.id)}
        <div class="card stack">
          <strong>{i + 1}. {item.title}</strong>
          <p class="muted">
            {item.observedDone
              ? 'Observed playback threshold met'
              : 'No verified playback completion'}{item.manualDone
              ? ' · Self-reported complete'
              : ''}
          </p>
          {#if item.duration}<p>
              Saved position: {Math.floor(item.position)} / {Math.floor(item.duration)} seconds (not watched
              duration)
            </p>{/if}
          {#if resumeLesson(item)}<a
              href={resumeLesson(item)}
              target="_blank"
              rel="noopener noreferrer">Resume lesson</a
            >{/if}
          <label
            ><input
              type="checkbox"
              checked={item.manualDone}
              disabled={busy}
              onchange={(event) => {
                const checked = event.currentTarget.checked;
                void run(
                  (value, id) =>
                    editLesson(value, id, item.id, (prior) => ({
                      ...prior,
                      manualDone: checked,
                    })),
                  'Manual status saved.',
                );
              }}
            /> Self-reported complete</label
          >
          <div class="actions">
            <button
              disabled={busy || i === 0}
              onclick={() =>
                run((value, id) => moveLesson(value, id, item.id, -1), 'Lesson moved.')}
              >Move up</button
            >
            <button
              disabled={busy || i === (course?.lessons.length ?? 0) - 1}
              onclick={() => run((value, id) => moveLesson(value, id, item.id, 1), 'Lesson moved.')}
              >Move down</button
            >
            <button class="danger" disabled={busy} onclick={() => confirmDeletion(course, item)}
              >Remove lesson</button
            >
          </div>
        </div>
      {/each}
      <button class="danger" disabled={busy} onclick={() => confirmDeletion(course)}
        >Delete course</button
      >
    </section>
  {/key}
{/if}

<style>
.kept-drafts article {
  min-width: 0;
  overflow-wrap: anywhere;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
strong,
h2,
p {
  overflow-wrap: anywhere;
}
</style>
