import { HttpError } from '@/lib/auth';
import { latestNotesInRange } from '@/lib/course-notes';
import { allRows } from '@/lib/exam';
import { supabaseAdmin } from '@/lib/supabase';
import type { Assignment, AssignmentFile, CopiedPassage } from '@/lib/types';

// Server only.

export async function requireAssignment(id: string, userId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, 'Assignment not found');
  const { data } = await supabaseAdmin().from('assignments')
    .select('*, courses!inner(user_id)').eq('id', id).eq('courses.user_id', userId).maybeSingle();
  if (!data) throw new HttpError(404, 'Assignment not found');
  const { courses, ...a } = data;
  void courses;
  return a as Assignment & { files: AssignmentFile[] };
}

// The assignment as Claude sees it: the original PDF (or the images inside a Word file) plus the
// extracted text, so figures and tables are read too.
export function assignmentParts(a: Assignment & { files: AssignmentFile[] }) {
  return [
    ...a.files.map(f => ({ type: 'file' as const, data: f.data, mediaType: f.media_type })),
    { type: 'text' as const, text: `<assignment title="${a.title}"${a.file_name ? ` file="${a.file_name}"` : ''}>\n${a.instructions}\n</assignment>` },
  ];
}

export function requirementList(a: Assignment) {
  return a.requirements.map((r, i) => `${i + 1}. [${r.kind}] ${r.text}`).join('\n');
}

// The chosen lectures' notes: what the instructor taught, so the solution uses the course's own
// terms and methods. The prompt forbids copying their wording, and copyCheck enforces it.
export async function courseBackground(a: Assignment) {
  if (a.lecture_from == null || a.lecture_to == null) return '';
  const notes = await latestNotesInRange(a.course_id, a.lecture_from, a.lecture_to);
  if (!notes.length) return '';
  return `<course_material note="for understanding only; never copy its wording or examples">\n${
    notes.map(n => `<lecture number="${n.number}">\n${n.markdown}\n</lecture>`).join('\n')}\n</course_material>`;
}

// ───────────────────────── copy check ─────────────────────────
// Any run of SHINGLE (10) or more words that also appears in the course's handouts, transcripts, own notes,
// past papers or generated notes is reported, so it can be rewritten. Words taken from the assignment
// itself (restating the question) don't count. Code and diagrams are skipped: short code idioms are
// shared by every program.

const SHINGLE = 10;

const words = (text: string) => text.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [];
const prose = (md: string) => md.replace(/```[\s\S]*?```/g, ' ').replace(/\$\$[\s\S]*?\$\$/g, ' ').replace(/`[^`\n]*`/g, ' ');

function shingles(ws: string[]) {
  const out: string[] = [];
  for (let i = 0; i + SHINGLE <= ws.length; i++) out.push(ws.slice(i, i + SHINGLE).join(' '));
  return out;
}

export async function copyCheck(a: Assignment, markdown: string): Promise<CopiedPassage[]> {
  const db = supabaseAdmin();
  const [materials, notes] = await Promise.all([
    allRows<{ kind: string; title: string | null; content: string; lectures: { number: number } | null }>((x, y) =>
      db.from('materials').select('kind, title, content, lectures(number)').eq('course_id', a.course_id).order('id').range(x, y)),
    latestNotesInRange(a.course_id, 1, 100000),
  ]);
  const own = new Set(shingles(words(a.instructions)));
  const index = new Map<string, string>();
  const add = (name: string, text: string) => {
    for (const s of shingles(words(text))) if (!own.has(s) && !index.has(s)) index.set(s, name);
  };
  for (const m of materials) {
    add(`${m.lectures ? `Lecture ${m.lectures.number} ` : ''}${m.kind.replace('_', ' ')}${m.title ? ` (${m.title})` : ''}`, m.content);
  }
  for (const n of notes) add(`Lecture ${n.number} notes`, n.markdown);

  // Original-case words of the solution, so reported passages read naturally.
  const shown = prose(markdown).normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [];
  const ws = shown.map(w => w.toLowerCase());
  const source: (string | undefined)[] = new Array(ws.length);
  shingles(ws).forEach((s, i) => {
    const hit = index.get(s);
    if (hit) for (let j = i; j < i + SHINGLE; j++) source[j] ??= hit;
  });

  const out: CopiedPassage[] = [];
  for (let i = 0; i < ws.length; i++) {
    if (!source[i]) continue;
    let j = i;
    while (j + 1 < ws.length && source[j + 1]) j++;
    out.push({ text: shown.slice(i, j + 1).join(' '), source: source[i]! });
    i = j;
  }
  return out;
}

export const placeholders = (md: string) => [...md.matchAll(/\[\[([^\]]+)\]\]/g)].map(m => m[1].trim());
