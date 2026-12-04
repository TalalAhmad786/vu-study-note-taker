import { supabaseAdmin } from '@/lib/supabase';
import type { BankQuestion, CoverageRow, Exam, MaterialKind, Topic } from '@/lib/types';

export async function courseExams(courseId: string) {
  const { data } = await supabaseAdmin().from('exams').select('*').eq('course_id', courseId).order('created_at');
  return (data ?? []) as Exam[];
}

// PostgREST returns at most 1000 rows per request; a final exam's question bank can be larger.
export async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>) {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw error;
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) return rows;
  }
}

// Every lecture number in the range gets a row, including lectures that don't exist yet.
export async function examCoverage(courseId: string, from: number, to: number): Promise<CoverageRow[]> {
  const db = supabaseAdmin();
  const { data, error } = await db.from('lectures')
    .select('id, number, title, materials(kind), notes(id, created_at)')
    .eq('course_id', courseId).gte('number', from).lte('number', to).order('number');
  if (error) throw error;

  const latest = new Map<number, string>();
  for (const l of data ?? []) {
    const n = [...(l.notes ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    if (n) latest.set(l.number, n.id);
  }
  const notesIds = [...latest.values()];
  const topics = notesIds.length
    ? await allRows<{ notes_id: string; bank_questions: { count: number }[] }>((a, b) =>
      db.from('topics').select('notes_id, bank_questions(count)').in('notes_id', notesIds).range(a, b))
    : [];
  const questions = new Map<string, number>();
  for (const t of topics) questions.set(t.notes_id, (questions.get(t.notes_id) ?? 0) + (t.bank_questions[0]?.count ?? 0));

  const byNumber = new Map((data ?? []).map(l => [l.number as number, l]));
  return Array.from({ length: to - from + 1 }, (_, i) => {
    const number = from + i;
    const l = byNumber.get(number);
    const kinds = new Set((l?.materials ?? []).map((m: { kind: MaterialKind }) => m.kind));
    const notesId = latest.get(number) ?? null;
    return {
      lecture: number, lectureId: l?.id ?? null, title: l?.title ?? null,
      transcript: kinds.has('transcript'), handout: kinds.has('handout'), notesId,
      topicsReady: !!notesId && questions.has(notesId), questions: notesId ? questions.get(notesId) ?? 0 : 0,
    };
  });
}

const readyNotes = (coverage: CoverageRow[]) => coverage.filter(c => c.topicsReady).map(c => c.notesId!);

// Topics built from each lecture's latest notes, in lecture then teaching order.
export async function examTopics(coverage: CoverageRow[]): Promise<Topic[]> {
  const notesIds = readyNotes(coverage);
  if (!notesIds.length) return [];
  const rows = await allRows<Omit<Topic, 'lecture'> & { lectures: { number: number } }>((a, b) => supabaseAdmin().from('topics')
    .select('id, lecture_id, position, title, importance, reason, markdown, lectures!inner(number)')
    .in('notes_id', notesIds).range(a, b));
  return rows.map(({ lectures, ...t }) => ({ ...t, lecture: lectures.number }))
    .sort((a, b) => a.lecture - b.lecture || a.position - b.position);
}

export async function examQuestions(coverage: CoverageRow[]): Promise<BankQuestion[]> {
  const notesIds = readyNotes(coverage);
  if (!notesIds.length) return [];
  const rows = await allRows<Omit<BankQuestion, 'lecture'> & { topics: { notes_id: string }; lectures: { number: number } }>((a, b) =>
    supabaseAdmin().from('bank_questions')
      .select('id, topic_id, type, marks, prompt, options, answer, explanation, topics!inner(notes_id), lectures!inner(number)')
      .in('topics.notes_id', notesIds).order('id').range(a, b));
  return rows.map(({ lectures, ...row }) => {
    const { topics, ...q } = row;  // only needed for the filter
    void topics;
    return { ...q, lecture: lectures.number };
  });
}

// Mastery = share of a topic's last 5 attempts answered correctly; topics never practised are absent.
// `seen` = when each question was last answered (ms), so new sessions can prefer questions not seen yet.
export async function topicMastery(courseId: string, topicIds: Set<string>) {
  const rows = await allRows<{ topic_id: string; question_id: string; correct: boolean; created_at: string }>((a, b) => supabaseAdmin().from('attempts')
    .select('topic_id, question_id, correct, created_at').eq('course_id', courseId).order('created_at', { ascending: false }).range(a, b));
  const recent = new Map<string, boolean[]>();
  const seen: Record<string, number> = {};
  for (const r of rows) {
    seen[r.question_id] ??= Date.parse(r.created_at);  // rows are newest first
    if (!topicIds.has(r.topic_id)) continue;
    const list = recent.get(r.topic_id) ?? [];
    if (list.length < 5) list.push(r.correct);
    recent.set(r.topic_id, list);
  }
  const mastery: Record<string, { pct: number; attempts: number }> = {};
  for (const [id, list] of recent) {
    mastery[id] = { pct: Math.round((100 * list.filter(Boolean).length) / list.length), attempts: list.length };
  }
  return { mastery, seen };
}
