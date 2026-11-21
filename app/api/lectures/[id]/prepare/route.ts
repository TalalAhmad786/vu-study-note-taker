import { anthropic } from '@ai-sdk/anthropic';
import { generateText, Output } from 'ai';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { HttpError, requireLecture, requireUser, route } from '@/lib/auth';
import { repairDiagrams } from '@/lib/diagrams';
import { BANK_SYSTEM, TOPICS_SYSTEM } from '@/lib/prompts';
import { CHEAP_MODEL, MODEL } from '@/lib/models';
import { supabaseAdmin } from '@/lib/supabase';
import { fromAiSdkUsage, logUsage } from '@/lib/usage';

// Exam prep for one lecture, in two steps the client runs in order (each fits one function call):
// "topics" splits the latest notes into exam topics with exam notes (Sonnet), "questions" writes the
// question bank for those topics (Haiku). Both are stored against the notes version and reused.
export const maxDuration = 300;

const Body = z.object({ step: z.enum(['topics', 'questions']) });

// Topics are built in two stages so a long lecture never outgrows one call: an outline of every
// topic (and which points of the notes it owns), then the exam notes for a few topics per call.
const OutlineSchema = z.object({
  topics: z.array(z.object({
    title: z.string(),
    importance: z.number().describe('3 = must know, 2 = likely, 1 = background'),
    reason: z.string(),
    covers: z.string().describe('Every point of the notes that belongs to this topic'),
  })),
});

const FillSchema = z.object({
  topics: z.array(z.object({ number: z.number(), markdown: z.string() })),
});

const BankSchema = z.object({
  questions: z.array(z.object({
    topic: z.number().describe('Topic number from the input'),
    type: z.enum(['mcq', 'short', 'long']),
    marks: z.number(),
    prompt: z.string(),
    options: z.array(z.string()).optional(),
    answer: z.string(),
    explanation: z.string(),
  })),
});

const TOPICS_PER_CALL = 3;

const inFlight = new Map<string, Promise<unknown>>();

type Ctx = { params: Promise<{ id: string }> };

export const POST = route(async (req: Request, { params }: Ctx) => {
  const user = await requireUser();
  const { id } = await params;
  const lecture = await requireLecture(id, user.id);
  const { step } = Body.parse(await req.json());
  const db = supabaseAdmin();

  const { data: notes } = await db.from('notes').select('id, markdown')
    .eq('lecture_id', id).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (!notes) throw new HttpError(400, `Lecture ${lecture.number} has no notes yet`);

  // A second click while the first call runs waits for it instead of paying twice.
  const key = `${notes.id}:${step}`;
  let job = inFlight.get(key);
  if (!job) {
    job = (step === 'topics' ? buildTopics : buildQuestions)({ notes, lecture, userId: user.id }).finally(() => inFlight.delete(key));
    inFlight.set(key, job);
  }
  return NextResponse.json(await job);
});

interface Job {
  notes: { id: string; markdown: string };
  lecture: { id: string; course_id: string; number: number };
  userId: string;
}

async function buildTopics({ notes, lecture, userId }: Job) {
  const db = supabaseAdmin();
  const { count } = await db.from('topics').select('id', { count: 'exact', head: true }).eq('notes_id', notes.id);
  if (count) return { topics: count, cached: true };

  // The lecture is the cached prefix of every call: the first notes call writes it and the rest,
  // which share its schema, read it at a tenth of the price.
  const source = `<lecture number="${lecture.number}">\n${notes.markdown}\n</lecture>`;
  const ask = async <T,>(schema: z.ZodType<T>, task: string) => {
    const { output, usage } = await generateText({
      model: anthropic(MODEL),
      output: Output.object({ schema }),
      instructions: TOPICS_SYSTEM,
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: source, providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } } },
          { type: 'text', text: task },
        ],
      }],
      maxOutputTokens: 32000,
      providerOptions: { anthropic: { effort: 'low' } },
    });
    await logUsage({ userId, courseId: lecture.course_id, operation: 'topics', model: MODEL, ...fromAiSdkUsage(usage) });
    return output;
  };

  const outline = await ask(OutlineSchema,
    'Stage 1 of 2: list the topics, without markdown. In "covers", name every point of the notes that belongs to the topic, so that together the topics cover the notes completely.');
  if (!outline.topics.length) throw new HttpError(502, `No topics came back for lecture ${lecture.number}; try again`);

  const numbered = outline.topics.map((t, i) => ({ ...t, number: i + 1 }));
  const plan = numbered.map(t => `${t.number}. ${t.title}: ${t.covers}`).join('\n');
  const groups = Array.from({ length: Math.ceil(numbered.length / TOPICS_PER_CALL) }, (_, g) =>
    numbered.slice(g * TOPICS_PER_CALL, (g + 1) * TOPICS_PER_CALL));
  const filled = new Map<number, string>();
  const fill = async (group: typeof numbered) => {
    const output = await ask(FillSchema, `<topic_plan>\n${plan}\n</topic_plan>\n\nStage 2 of 2: write "markdown" for topics ${group.map(t => t.number).join(', ')} only, covering every point the plan gives them.`);
    for (const t of output.topics) if (group.some(g => g.number === t.number)) filled.set(t.number, t.markdown);
  };
  await fill(groups[0]);
  await Promise.all(groups.slice(1).map(fill));
  const missing = numbered.filter(t => !filled.get(t.number)?.trim());
  if (missing.length) throw new HttpError(502, `Notes for ${missing.length} topic(s) of lecture ${lecture.number} did not come back; try again`);
  const usage = { userId, courseId: lecture.course_id, operation: 'topics' as const };
  await Promise.all([...filled].map(async ([n, md]) => filled.set(n, await repairDiagrams(md, usage))));

  const { error } = await db.from('topics').insert(numbered.map((t, i) => ({
    course_id: lecture.course_id, lecture_id: lecture.id, notes_id: notes.id, position: i,
    title: t.title, importance: Math.min(3, Math.max(1, Math.round(t.importance))), reason: t.reason, markdown: filled.get(t.number)!,
  })));
  if (error) throw error;
  return { topics: numbered.length, cached: false };
}

async function buildQuestions({ notes, lecture, userId }: Job) {
  const db = supabaseAdmin();
  const { data: topics } = await db.from('topics').select('id, title, importance, markdown')
    .eq('notes_id', notes.id).order('position');
  if (!topics?.length) throw new HttpError(400, `Build lecture ${lecture.number}'s topics first`);
  const { count } = await db.from('bank_questions').select('id', { count: 'exact', head: true })
    .in('topic_id', topics.map(t => t.id));
  if (count) return { questions: count, cached: true };

  // A few topics per call keeps each answer well inside the output limit however large the bank
  // gets, and the calls run in parallel.
  const groups = Array.from({ length: Math.ceil(topics.length / TOPICS_PER_CALL) }, (_, g) =>
    topics.map((t, i) => ({ ...t, number: i + 1 })).slice(g * TOPICS_PER_CALL, (g + 1) * TOPICS_PER_CALL));
  const results = await Promise.all(groups.map(async group => {
    const input = group.map(t =>
      `<topic number="${t.number}" importance="${t.importance}" title="${t.title}">\n${t.markdown}\n</topic>`).join('\n\n');
    const { output, usage } = await generateText({
      model: anthropic(CHEAP_MODEL),
      output: Output.object({ schema: BankSchema }),
      instructions: BANK_SYSTEM,
      prompt: `Lecture ${lecture.number}.\n\n${input}`,
      maxOutputTokens: 32000,
      providerOptions: { anthropic: { effort: 'low' } },
    });
    await logUsage({ userId, courseId: lecture.course_id, operation: 'topics', model: CHEAP_MODEL, ...fromAiSdkUsage(usage) });
    return output.questions.filter(q => group.some(t => t.number === q.topic));
  }));

  // Structured output can't enforce "exactly 4 options containing the answer". Match the answer to
  // its option loosely before giving up on an MCQ, so a stray space or capital doesn't lose it.
  const norm = (x: string) => x.trim().toLowerCase().replace(/^[a-d][.)]\s*/, '');
  const rows = results.flat().flatMap(q => {
    let answer = q.answer;
    if (q.type === 'mcq') {
      const match = q.options?.find(o => norm(o) === norm(q.answer));
      if (!q.options || q.options.length < 2 || !match) return [];
      answer = match;
    }
    return [{
      course_id: lecture.course_id, lecture_id: lecture.id, topic_id: topics[q.topic - 1].id,
      type: q.type, marks: q.type === 'mcq' ? 1 : Math.max(1, Math.round(q.marks)),
      prompt: q.prompt, options: q.type === 'mcq' ? q.options : null, answer, explanation: q.explanation,
    }];
  });
  if (!rows.length) throw new HttpError(502, `No usable questions came back for lecture ${lecture.number}; try again`);
  // "Draw and label" questions carry their diagram in the model answer.
  const usage = { userId, courseId: lecture.course_id, operation: 'topics' as const };
  await Promise.all(rows.map(async r => { r.answer = await repairDiagrams(r.answer, usage); }));
  const { error } = await db.from('bank_questions').insert(rows);
  if (error) throw error;
  return { questions: rows.length, cached: false };
}
