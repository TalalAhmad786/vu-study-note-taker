import { NextResponse } from 'next/server';
import { requireCourse, requireUser, route } from '@/lib/auth';
import { CreateAssignment } from '@/lib/assignment-body';
import { supabaseAdmin } from '@/lib/supabase';

type Ctx = { params: Promise<{ id: string }> };

export const POST = route(async (req: Request, { params }: Ctx) => {
  const user = await requireUser();
  const { id: courseId } = await params;
  await requireCourse(courseId, user.id);
  const body = CreateAssignment.parse(await req.json());
  const { data, error } = await supabaseAdmin().from('assignments')
    .insert({ ...body, course_id: courseId }).select('id').single();
  if (error) throw error;
  return NextResponse.json(data);
});
