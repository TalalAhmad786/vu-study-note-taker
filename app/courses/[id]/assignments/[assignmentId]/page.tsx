import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { PageLoading } from '@/components/page-loading';
import { pageCourse, pageUser } from '@/lib/auth';
import { requireAssignment } from '@/lib/assignment';
import { AssignmentWorkspace } from './assignment-workspace';

async function AssignmentPageBody({ params }: { params: Promise<{ id: string; assignmentId: string }> }) {
  const { id, assignmentId } = await params;
  const user = await pageUser();
  const course = await pageCourse(id, user.id);
  const a = await requireAssignment(assignmentId, user.id).catch(() => notFound());
  if (a.course_id !== id) notFound();
  const { files, ...assignment } = a;   // the original file stays on the server
  return <AssignmentWorkspace course={course} assignment={assignment} attached={files.length} />;
}

export default function AssignmentPage(props: { params: Promise<{ id: string; assignmentId: string }> }) {
  return (
    <Suspense fallback={<PageLoading label="Loading assignment" />}>
      <AssignmentPageBody {...props} />
    </Suspense>
  );
}
