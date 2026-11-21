import { NextResponse } from 'next/server';
import { HttpError, requireCourse, requireUser, route } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { ExamBody } from '@/lib/exam-body';

type Ctx = { params: Promise<{ id: string }> };

async function ownedExam(examId: string, userId: string) {
  const { data } = await supabaseAdmin().from('exams').select('id, course_id').eq('id', examId).maybeSingle();
  if (!data) throw new HttpError(404, 'Exam not found');
  await requireCourse(data.course_id, userId);
  return data;
}

export const PATCH = route(async (req: Request, { params }: Ctx) => {
  const user = await requireUser();
  const { id } = await params;
  await ownedExam(id, user.id);
  const exam = ExamBody.parse(await req.json());
  const { data, error } = await supabaseAdmin().from('exams').update(exam).eq('id', id).select('*').single();
  if (error) throw error;
  return NextResponse.json(data);
});

export const DELETE = route(async (_req: Request, { params }: Ctx) => {
  const user = await requireUser();
  const { id } = await params;
  await ownedExam(id, user.id);
  const { error } = await supabaseAdmin().from('exams').delete().eq('id', id);
  if (error) throw error;
  return NextResponse.json({ ok: true });
});
