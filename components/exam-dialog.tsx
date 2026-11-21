'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RangePicker } from '@/components/range-picker';
import type { Exam, ExamKind } from '@/lib/types';

const KIND_TITLES: Record<ExamKind, string> = { midterm: 'Midterm', final: 'Final', custom: 'Exam' };

// Create an exam (no `exam` prop) or edit one. Midterm ranges differ by course, so nothing is
// assumed: the student picks the lectures; Final starts as every lecture so far.
export function ExamDialog({ courseId, max, lastUsed, exam, trigger }: {
  courseId: string; max: number; lastUsed: number; exam?: Exam; trigger: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ExamKind>(exam?.kind ?? 'midterm');
  const [title, setTitle] = useState(exam?.title ?? 'Midterm');
  const [range, setRange] = useState({ from: exam?.lecture_from ?? 1, to: exam?.lecture_to ?? Math.max(lastUsed, 1) });
  const [date, setDate] = useState(exam?.exam_date ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function chooseKind(k: ExamKind) {
    setKind(k);
    if (Object.values(KIND_TITLES).includes(title)) setTitle(KIND_TITLES[k]);
    if (k === 'final') setRange({ from: 1, to: Math.max(lastUsed, 1) });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await fetch(exam ? `/api/exams/${exam.id}` : `/api/courses/${courseId}/exams`, {
      method: exam ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, title, lecture_from: range.from, lecture_to: range.to, exam_date: date || null }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(data.error ?? 'Could not save the exam');
    setOpen(false);
    if (exam) router.refresh();
    else router.push(`/courses/${courseId}/exams/${data.id}`);
  }

  return (
    <>
      <Button variant={exam ? 'outline' : 'default'} size={exam ? 'sm' : 'default'} onClick={() => setOpen(true)}>{trigger}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <form onSubmit={submit} className="space-y-4">
            <DialogHeader><DialogTitle>{exam ? 'Edit exam' : 'New exam'}</DialogTitle></DialogHeader>
            <div className="flex gap-2">
              {(['midterm', 'final', 'custom'] as const).map(k => (
                <Button key={k} type="button" size="sm" variant={kind === k ? 'default' : 'outline'} onClick={() => chooseKind(k)}>
                  {k === 'custom' ? 'Other' : KIND_TITLES[k]}
                </Button>
              ))}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="exam-title">Name</Label>
              <Input id="exam-title" required maxLength={80} value={title} onChange={e => setTitle(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Syllabus</Label>
              <RangePicker max={Math.max(max, range.to)} from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
              <p className="text-xs text-muted-foreground">Lectures {range.from}–{range.to} ({range.to - range.from + 1} lectures)</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="exam-date">Exam date (optional)</Label>
              <Input id="exam-date" type="date" value={date} onChange={e => setDate(e.target.value)} className="w-44" />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <DialogFooter><Button type="submit" disabled={busy}>{busy ? 'Saving…' : exam ? 'Save' : 'Create exam'}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
