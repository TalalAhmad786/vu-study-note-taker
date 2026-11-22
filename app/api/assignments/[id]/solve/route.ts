import { anthropic } from '@ai-sdk/anthropic';
import { generateText, Output, type ModelMessage } from 'ai';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { HttpError, requireUser, route } from '@/lib/auth';
import { assignmentParts, copyCheck, courseBackground, placeholders, requireAssignment, requirementList } from '@/lib/assignment';
import { repairDiagrams } from '@/lib/diagrams';
import { MODEL } from '@/lib/models';
import {
  ASSIGNMENT_CHECK_SYSTEM, ASSIGNMENT_READ_SYSTEM, ASSIGNMENT_REVISE_SYSTEM, ASSIGNMENT_WRITE_SYSTEM,
} from '@/lib/prompts';
import { supabaseAdmin } from '@/lib/supabase';
import { fromAiSdkUsage, logUsage } from '@/lib/usage';
import type { AssignmentCheck } from '@/lib/types';

// Solving an assignment, in steps the client runs in order (each fits one function call):
//   read    list every instruction in the assignment (requirements)
//   write   write the solution against that list
//   check   copy check against the course material + Claude checks every requirement and looks for mistakes
//   revise  fix what the check found; the client then checks again
export const maxDuration = 300;

const Body = z.object({ step: z.enum(['read', 'write', 'check', 'revise']) });

const ReadSchema = z.object({
  title: z.string().describe('Short title for the assignment, e.g. "CS607 Assignment 1"'),
  requirements: z.array(z.object({ text: z.string(), kind: z.enum(['content', 'format', 'submission']) })),
  notes: z.string().describe('Anything unclear or impossible in a Word document; empty if none'),
});

const CheckSchema = z.object({
  requirements: z.array(z.object({ number: z.number(), met: z.boolean(), problem: z.string().describe('Empty when met') })),
  mistakes: z.array(z.string()),
});

const inFlight = new Map<string, Promise<unknown>>();

type Ctx = { params: Promise<{ id: string }> };

export const POST = route(async (req: Request, { params }: Ctx) => {
  const user = await requireUser();
  const { id } = await params;
  const { step } = Body.parse(await req.json());
  const key = `${id}:${step}`;
  let job = inFlight.get(key);
  if (!job) {
    job = run(id, user.id, step).finally(() => inFlight.delete(key));
    inFlight.set(key, job);
  }
  return NextResponse.json(await job);
});

async function run(id: string, userId: string, step: z.infer<typeof Body>['step']) {
  const a = await requireAssignment(id, userId);
  const db = supabaseAdmin();
  const usage = { userId, courseId: a.course_id, operation: 'assignment' as const };
  const save = async (fields: Record<string, unknown>) => {
    const { error } = await db.from('assignments').update({ ...fields, updated_at: new Date().toISOString() }).eq('id', id);
    if (error) throw error;
  };
  const studentLine = [
    a.student_name ? `Student name: ${a.student_name}` : '',
    a.student_id ? `Student ID: ${a.student_id} (use it only where the assignment asks for values based on it)` : '',
  ].filter(Boolean).join('\n') || 'The student has not given a name or ID.';

  // The assignment file goes first and is cached: every step re-reads it. `shared` (requirements and
  // lecture notes, often 100K+ tokens) is cached too, so write → revise pays for it once.
  const cache = { anthropic: { cacheControl: { type: 'ephemeral' as const } } };
  const withAssignment = (text: string, shared?: string): ModelMessage[] => [{
    role: 'user',
    content: [
      ...assignmentParts(a).map((p, i, all) => (i === all.length - 1 ? { ...p, providerOptions: cache } : p)),
      ...(shared ? [{ type: 'text' as const, text: shared, providerOptions: cache }] : []),
      { type: 'text', text },
    ],
  }];

  if (step === 'read') {
    const { output, usage: u } = await generateText({
      model: anthropic(MODEL),
      output: Output.object({ schema: ReadSchema }),
      instructions: ASSIGNMENT_READ_SYSTEM,
      messages: withAssignment('List every requirement of this assignment.'),
      maxOutputTokens: 32000,
      providerOptions: { anthropic: { effort: 'high', thinking: { type: 'adaptive' } } },
    });
    await logUsage({ ...usage, model: MODEL, ...fromAiSdkUsage(u) });
    if (!output.requirements.length) throw new HttpError(502, 'No instructions came back from the assignment; try again');
    const title = a.title === a.file_name || !a.title.trim() ? output.title : a.title;
    await save({ requirements: output.requirements, notes: output.notes.trim() || null, title });
    return { requirements: output.requirements.length };
  }

  if (!a.requirements.length) throw new HttpError(400, 'Read the assignment first');
  const background = await courseBackground(a);
  const context = [
    `<requirements>\n${requirementList(a)}\n</requirements>`,
    a.notes ? `<reader_notes>\n${a.notes}\n</reader_notes>` : '',
    background,
    studentLine,
  ].filter(Boolean).join('\n\n');

  const write = async (system: string, task: string) => {
    const { text, finishReason, usage: u } = await generateText({
      model: anthropic(MODEL),
      instructions: system,
      messages: withAssignment(task, context),
      maxOutputTokens: 64000,
      providerOptions: { anthropic: { effort: 'high', thinking: { type: 'adaptive' } } },
    });
    await logUsage({ ...usage, model: MODEL, ...fromAiSdkUsage(u) });
    // A solution cut off at the output limit would silently lose its last questions; never save it.
    if (finishReason === 'length') throw new HttpError(502, 'The solution was longer than one answer allows and was cut off, so it was not saved.');
    const md = text.trim().replace(/^```(?:markdown|md)?\s*\n([\s\S]*)\n```$/, '$1').trim();
    if (!md) throw new HttpError(502, 'No solution came back; try again');
    return repairDiagrams(md, usage);
  };

  if (step === 'write') {
    const markdown = await write(ASSIGNMENT_WRITE_SYSTEM,
      'Read the assignment and the requirements again, then write the complete solution.');
    await save({ markdown, check_result: null, model: MODEL });
    return { written: true };
  }

  if (!a.markdown) throw new HttpError(400, 'Write the solution first');

  if (step === 'check') {
    const [copied, { output, usage: u }] = await Promise.all([
      copyCheck(a, a.markdown),
      generateText({
        model: anthropic(MODEL),
        output: Output.object({ schema: CheckSchema }),
        instructions: ASSIGNMENT_CHECK_SYSTEM,
        messages: withAssignment(`<requirements>\n${requirementList(a)}\n</requirements>\n\n<solution>\n${a.markdown}\n</solution>\n\nCheck the solution against every requirement, then list real mistakes.`),
        maxOutputTokens: 32000,
        providerOptions: { anthropic: { effort: 'high', thinking: { type: 'adaptive' } } },
      }),
    ]);
    await logUsage({ ...usage, model: MODEL, ...fromAiSdkUsage(u) });
    const result: AssignmentCheck = {
      unmet: output.requirements
        .filter(r => !r.met && r.number >= 1 && r.number <= a.requirements.length)
        .map(r => ({ requirement: r.number, problem: r.problem })),
      mistakes: output.mistakes.filter(m => m.trim()),
      copied,
      placeholders: placeholders(a.markdown),
      checkedAt: new Date().toISOString(),
    };
    await save({ check_result: result });
    return result;
  }

  // revise
  const c = a.check_result;
  if (!c) throw new HttpError(400, 'Check the solution first');
  const problems = [
    ...c.unmet.map(u => `- Requirement ${u.requirement} not met (${a.requirements[u.requirement - 1]?.text}): ${u.problem}`),
    ...c.mistakes.map(m => `- Mistake: ${m}`),
    ...c.copied.map(p => `- Wording matches ${p.source}, rewrite it completely: "${p.text}"`),
  ];
  if (!problems.length) return { revised: false };
  const markdown = await write(ASSIGNMENT_REVISE_SYSTEM,
    `<solution>\n${a.markdown}\n</solution>\n\n<problems>\n${problems.join('\n')}\n</problems>\n\nFix every problem and output the complete revised solution.`);
  await save({ markdown, check_result: null });
  return { revised: true };
}
