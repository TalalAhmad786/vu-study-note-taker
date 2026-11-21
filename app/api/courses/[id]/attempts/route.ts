import { NextResponse } from 'next/server';
import { z } from 'zod';
import { HttpError, requireCourse, requireUser, route } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase';

const Body = z.object({
  attempts: z.array(z.object({
    questionId: z.string().uuid(),
    correct: z.boolean(),
    score: z.number().int().min(1).max(5).nullable().default(null),
    answer: z.string().max(20000).nullable().default(null),
  })).min(1).max(100),
});

type Ctx = { params: Promise<{ id: string }> };

// Practice and mock exams record every answer so topic mastery can be worked out.
export const POST = route(async (req: Request, { params }: Ctx) => {
  const user = await requireUser();
  const { id: courseId } = await params;
  await requireCourse(courseId, user.id);
  const { attempts } = Body.parse(await req.json());
  const db = supabaseAdmin();

  const { data: questions } = await db.from('bank_questions').select('id, topic_id')
    .eq('course_id', courseId).in('id', attempts.map(a => a.questionId));
  const topicOf = new Map((questions ?? []).map(q => [q.id as string, q.topic_id as string]));
  if (attempts.some(a => !topicOf.has(a.questionId))) throw new HttpError(400, 'Unknown question');

  const { error } = await db.from('attempts').insert(attempts.map(a => ({
    course_id: courseId, question_id: a.questionId, topic_id: topicOf.get(a.questionId),
    correct: a.correct, score: a.score, answer: a.answer,
  })));
  if (error) throw error;
  return NextResponse.json({ ok: true });
});
