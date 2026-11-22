import { Suspense } from 'react';
import Link from 'next/link';
import { AssignmentDialog } from '@/components/assignment-dialog';
import { PageLoading } from '@/components/page-loading';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { pageCourse, pageUser } from '@/lib/auth';
import { lectureTiles } from '@/lib/course-data';
import { supabaseAdmin } from '@/lib/supabase';

async function AssignmentsPageBody({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await pageUser();
  const course = await pageCourse(id, user.id);
  const [{ lastUsed }, { data }] = await Promise.all([
    lectureTiles(id),
    supabaseAdmin().from('assignments').select('id, title, file_name, markdown, check_result, updated_at')
      .eq('course_id', id).order('created_at', { ascending: false }),
  ]);
  const list = (data ?? []) as { id: string; title: string; file_name: string | null; markdown: string | null; check_result: unknown; updated_at: string }[];

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">
      <Link href={`/courses/${id}`} className="text-xs text-muted-foreground hover:text-foreground">← {course.code} · {course.name}</Link>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Assignments</h1>
          <p className="text-sm text-muted-foreground">Upload an assignment; Claude follows its instructions, writes an original solution and gives it back as a Word file.</p>
        </div>
        <AssignmentDialog courseId={id} lastUsed={lastUsed} />
      </div>
      {list.length ? (
        <div className="grid gap-3">
          {list.map(a => (
            <Link key={a.id} href={`/courses/${id}/assignments/${a.id}`}>
              <Card className="transition-colors hover:bg-muted/40">
                <CardContent className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{a.title}</p>
                    {a.file_name && <p className="truncate text-sm text-muted-foreground">{a.file_name}</p>}
                  </div>
                  <Badge variant={a.check_result ? 'default' : 'outline'}>{a.check_result ? 'Checked' : a.markdown ? 'Written' : 'Not solved'}</Badge>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      ) : (
        <p className="py-12 text-center text-sm text-muted-foreground">No assignments yet. Press “New assignment” and upload the file.</p>
      )}
    </main>
  );
}

export default function AssignmentsPage(props: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<PageLoading label="Loading assignments" />}>
      <AssignmentsPageBody {...props} />
    </Suspense>
  );
}
