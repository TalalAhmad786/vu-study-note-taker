'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ParserSelect, useParserMode } from '@/components/parser-select';
import { RangePicker } from '@/components/range-picker';
import { ASSIGNMENT_ACCEPT, readAssignment, type ReadAssignment } from '@/lib/assignment-file';

const STUDENT_KEY = 'vu-student';

function savedStudent(): { name: string; id: string } {
  try {
    return { name: '', id: '', ...JSON.parse(localStorage.getItem(STUDENT_KEY) ?? '{}') };
  } catch {
    return { name: '', id: '' };
  }
}

// Upload an assignment (PDF or Word). The extracted text is shown so it can be checked before
// anything is solved; the student's name and ID are remembered in this browser.
export function AssignmentDialog({ courseId, lastUsed }: { courseId: string; lastUsed: number }) {
  const router = useRouter();
  const parser = useParserMode();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [read, setRead] = useState<ReadAssignment | null>(null);
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [useNotes, setUseNotes] = useState(lastUsed > 0);
  const [range, setRange] = useState({ from: 1, to: Math.max(lastUsed, 1) });
  const [student, setStudent] = useState(savedStudent);
  const [progress, setProgress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function onFile(f: File | null) {
    setFile(f);
    setRead(null);
    setText('');
    setError('');
    if (!f) return;
    setBusy(true);
    try {
      const r = await readAssignment(f, parser.mode, setProgress);
      setRead(r);
      setText(r.instructions);
      setTitle(f.name.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read the file');
    } finally {
      setProgress('');
      setBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!read || !file) return;
    setBusy(true);
    setError('');
    try { localStorage.setItem(STUDENT_KEY, JSON.stringify(student)); } catch { /* best-effort */ }
    const res = await fetch(`/api/courses/${courseId}/assignments`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: title.trim() || file.name, file_name: file.name, instructions: text, files: read.files,
        lecture_from: useNotes ? range.from : null, lecture_to: useNotes ? range.to : null,
        student_name: student.name.trim() || null, student_id: student.id.trim() || null,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(data.error ?? 'Could not save the assignment');
    setOpen(false);
    router.push(`/courses/${courseId}/assignments/${data.id}?start=1`);
  }

  return (
    <>
      <Button onClick={() => setOpen(true)}>New assignment</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <form onSubmit={submit} className="space-y-4">
            <DialogHeader>
              <DialogTitle>New assignment</DialogTitle>
              <DialogDescription>Upload the assignment file exactly as you received it. Claude reads every instruction in it first.</DialogDescription>
            </DialogHeader>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="assignment-file">Assignment file (PDF or Word)</Label>
                <ParserSelect {...parser} disabled={busy} />
              </div>
              <Input id="assignment-file" type="file" accept={ASSIGNMENT_ACCEPT} disabled={busy}
                onChange={e => onFile(e.target.files?.[0] ?? null)} />
              {progress && <p className="text-xs text-muted-foreground">{progress}</p>}
              {read?.warnings.map(w => <p key={w} className="text-xs text-amber-600 dark:text-amber-400">{w}</p>)}
              {read && read.files.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  {read.files[0].media_type === 'application/pdf' ? 'The original PDF is attached' : `${read.files.length} picture(s) attached`}, so Claude also sees figures and tables.
                </p>
              )}
            </div>

            {read && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="assignment-title">Name</Label>
                  <Input id="assignment-title" required maxLength={200} value={title} onChange={e => setTitle(e.target.value)} />
                </div>
                <details className="rounded-lg border p-2 text-sm">
                  <summary className="cursor-pointer text-muted-foreground">Text read from the file ({text.split(/\s+/).filter(Boolean).length} words). Check it, and fix anything misread.</summary>
                  <Textarea className="mt-2 max-h-80 font-mono text-xs" value={text} onChange={e => setText(e.target.value)} />
                </details>
                <div className="space-y-1.5">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={useNotes} disabled={lastUsed === 0} onChange={e => setUseNotes(e.target.checked)} />
                    Use my lecture notes so the solution follows what was taught
                  </label>
                  {useNotes && <RangePicker max={Math.max(lastUsed, range.to, 1)} from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />}
                  <p className="text-xs text-muted-foreground">The notes are used for understanding only. The solution is written in new words and is checked against all your course material for copied wording.</p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="student-name">Your name (optional)</Label>
                    <Input id="student-name" maxLength={120} value={student.name} onChange={e => setStudent({ ...student, name: e.target.value })} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="student-id">Student ID (optional)</Label>
                    <Input id="student-id" maxLength={40} value={student.id} onChange={e => setStudent({ ...student, id: e.target.value })} placeholder="BC123456789" />
                  </div>
                </div>
              </>
            )}

            {error && <p className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="submit" disabled={busy || !read || !text.trim()}>{busy && read ? 'Saving…' : 'Solve assignment'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
