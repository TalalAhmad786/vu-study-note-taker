import { Suspense } from 'react';
import Link from 'next/link';
import { PageLoading } from '@/components/page-loading';
import { Card, CardContent } from '@/components/ui/card';
import { ExamDialog } from '@/components/exam-dialog';
import { pageCourse, pageUser } from '@/lib/auth';
import { lectureTiles } from '@/lib/course-data';
import { courseExams } from '@/lib/exam';
import { daysUntil } from '@/lib/utils';

async function ExamsPageBody({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await pageUser();
  const course = await pageCourse(id, user.id);
  const [{ max, lastUsed }, exams] = await Promise.all([lectureTiles(id), courseExams(id)]);

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">
      <Link href={`/courses/${id}`} className="text-xs text-muted-foreground hover:text-foreground">← {course.code} · {course.name}</Link>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Exam prep</h1>
          <p className="text-sm text-muted-foreground">Choose the syllabus, then study topic by topic, practise and sit mock papers — all from your lectures.</p>
        </div>
        <ExamDialog courseId={id} max={max} lastUsed={lastUsed} trigger="New exam" />
      </div>
      {exams.length ? (
        <div className="grid gap-3">
          {exams.map(e => {
            const days = daysUntil(e.exam_date);
            return (
              <Link key={e.id} href={`/courses/${id}/exams/${e.id}`}>
                <Card className="transition-colors hover:bg-muted/40">
                  <CardContent className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    <div>
                      <p className="font-medium">{e.title}</p>
                      <p className="text-sm text-muted-foreground">Lectures {e.lecture_from}–{e.lecture_to}</p>
                    </div>
                    {days !== null && (
                      <span className="text-sm text-muted-foreground">
                        {days > 0 ? `${days} day${days === 1 ? '' : 's'} left` : days === 0 ? 'Today' : 'Done'}
                      </span>
                    )}
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>
      ) : (
        <p className="py-12 text-center text-sm text-muted-foreground">No exams yet. Press “New exam” and choose its lectures.</p>
      )}
    </main>
  );
}

export default function ExamsPage(props: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<PageLoading label="Loading exams" />}>
      <ExamsPageBody {...props} />
    </Suspense>
  );
}
