import { NextResponse } from 'next/server';
import { requireUser, route } from '@/lib/auth';
import { requireAssignment } from '@/lib/assignment';
import { EditAssignment } from '@/lib/assignment-body';
import { supabaseAdmin } from '@/lib/supabase';

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = route(async (req: Request, { params }: Ctx) => {
  const user = await requireUser();
  const { id } = await params;
  await requireAssignment(id, user.id);
  const body = EditAssignment.parse(await req.json());
  const { error } = await supabaseAdmin().from('assignments')
    .update({ ...body, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) throw error;
  return NextResponse.json({ ok: true });
});

export const DELETE = route(async (_req: Request, { params }: Ctx) => {
  const user = await requireUser();
  const { id } = await params;
  await requireAssignment(id, user.id);
  const { error } = await supabaseAdmin().from('assignments').delete().eq('id', id);
  if (error) throw error;
  return NextResponse.json({ ok: true });
});
