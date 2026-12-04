import { Suspense } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PageLoading } from '@/components/page-loading';
import { ExamDialog } from '@/components/exam-dialog';
import { pageCourse, pageUser } from '@/lib/auth';
import { lectureTiles } from '@/lib/course-data';
import { examCoverage, examQuestions, examTopics, topicMastery } from '@/lib/exam';
import { supabaseAdmin } from '@/lib/supabase';
import type { Exam } from '@/lib/types';
import { daysUntil } from '@/lib/utils';
import { ExamWorkspace } from './exam-workspace';

async function ExamPageBody({ params }: { params: Promise<{ id: string; examId: string }> }) {
  const { id, examId } = await params;
  const user = await pageUser();
  const course = await pageCourse(id, user.id);
  if (!/^[0-9a-f-]{36}$/i.test(examId)) notFound();
  const { data } = await supabaseAdmin().from('exams').select('*').eq('id', examId).eq('course_id', id).maybeSingle();
  if (!data) notFound();
  const exam = data as Exam;

  const [{ max, lastUsed }, coverage] = await Promise.all([
    lectureTiles(id), examCoverage(id, exam.lecture_from, exam.lecture_to),
  ]);
  const [topics, questions] = await Promise.all([examTopics(coverage), examQuestions(coverage)]);
  const { mastery, seen } = await topicMastery(id, new Set(topics.map(t => t.id)));
  const days = daysUntil(exam.exam_date);

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">
      <Link href={`/courses/${id}/exams`} className="text-xs text-muted-foreground hover:text-foreground">← {course.code} · Exam prep</Link>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{exam.title}</h1>
          <p className="text-sm text-muted-foreground">
            {course.code} · Lectures {exam.lecture_from}–{exam.lecture_to}
            {days !== null && ` · ${days > 0 ? `${days} day${days === 1 ? '' : 's'} left` : days === 0 ? 'today' : 'finished'}`}
          </p>
        </div>
        <ExamDialog courseId={id} max={max} lastUsed={lastUsed} exam={exam} trigger="Edit" />
      </div>
      <ExamWorkspace courseId={id} exam={exam} coverage={coverage} topics={topics} questions={questions} initialMastery={mastery} initialSeen={seen} />
    </main>
  );
}

export default function ExamPage(props: { params: Promise<{ id: string; examId: string }> }) {
  return (
    <Suspense fallback={<PageLoading label="Loading exam" />}>
      <ExamPageBody {...props} />
    </Suspense>
  );
}
