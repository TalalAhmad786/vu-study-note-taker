'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Markdown } from '@/components/markdown';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { Assignment, AssignmentCheck, Course } from '@/lib/types';

type Step = 'read' | 'write' | 'check' | 'revise';
const STEP_LABEL: Record<Step, string> = {
  read: 'Reading every instruction in the assignment…',
  write: 'Writing the solution (this can take a few minutes)…',
  check: 'Checking it against every instruction and your course material…',
  revise: 'Fixing what the check found…',
};
const MAX_REVISIONS = 2;
const KIND_LABEL = { content: 'Answer', format: 'Format', submission: 'You do this' } as const;
const FONTS = ['Times New Roman', 'Calibri', 'Arial'];

const problemCount = (c: AssignmentCheck | null) => (c ? c.unmet.length + c.mistakes.length + c.copied.length : 0);

async function callStep(id: string, step: Step) {
  const res = await fetch(`/api/assignments/${id}/solve`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ step }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `The "${step}" step failed`);
  return data;
}

export function AssignmentWorkspace({ course, assignment: a, attached }: {
  course: Course; assignment: Omit<Assignment, 'files'>; attached: number;
}) {
  const router = useRouter();
  const search = useSearchParams();
  const [running, setRunning] = useState<Step | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [font, setFont] = useState(FONTS[0]);
  const [size, setSize] = useState(12);
  const [fileName, setFileName] = useState(a.student_id || a.title);
  const [exporting, setExporting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const started = useRef(false);

  // Read → write → check, then up to MAX_REVISIONS rounds of revise → check while problems remain.
  async function solve(from: 'read' | 'write' | 'check') {
    setError('');
    const order: Step[] = from === 'read' ? ['read', 'write', 'check'] : from === 'write' ? ['write', 'check'] : ['check'];
    try {
      let check: AssignmentCheck | null = null;
      for (const step of order) {
        setRunning(step);
        const out = await callStep(a.id, step);
        if (step === 'check') check = out;
        router.refresh();
      }
      for (let round = 0; round < MAX_REVISIONS && problemCount(check) > 0; round++) {
        setRunning('revise');
        await callStep(a.id, 'revise');
        router.refresh();
        setRunning('check');
        check = await callStep(a.id, 'check');
        router.refresh();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(null);
    }
  }

  // A new upload arrives with ?start=1 and is solved straight away.
  useEffect(() => {
    if (started.current || search.get('start') !== '1') return;
    started.current = true;
    router.replace(`/courses/${course.id}/assignments/${a.id}`);
    if (!a.requirements.length) setTimeout(() => void solve('read'), 0);
  });

  async function saveEdit() {
    setSaving(true);
    const res = await fetch(`/api/assignments/${a.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ markdown: draft }),
    });
    setSaving(false);
    if (!res.ok) return setError((await res.json().catch(() => ({}))).error ?? 'Could not save');
    setEditing(false);
    router.refresh();
  }

  async function download() {
    if (!a.markdown) return;
    setExporting(true);
    setError('');
    try {
      const { markdownToDocx } = await import('@/lib/docx-export');
      const blob = await markdownToDocx(a.markdown, {
        title: a.title, course: `${course.code} ${course.name}`, studentName: a.student_name, studentId: a.student_id, font, size,
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${(fileName.trim() || 'assignment').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\.docx$/i, '')}.docx`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      setError(`Could not make the Word file: ${e instanceof Error ? e.message : e}`);
    } finally {
      setExporting(false);
    }
  }

  async function remove() {
    await fetch(`/api/assignments/${a.id}`, { method: 'DELETE' });
    router.push(`/courses/${course.id}/assignments`);
    router.refresh();
  }

  const c = a.check_result;
  const unmet = new Map((c?.unmet ?? []).map(u => [u.requirement, u.problem]));
  const busy = running !== null;
  const submission = a.requirements.filter(r => r.kind === 'submission');

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 space-y-5 px-4 py-6">
      <div>
        <Link href={`/courses/${course.id}/assignments`} className="text-xs text-muted-foreground hover:text-foreground">← {course.code} · Assignments</Link>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight">{a.title}</h1>
            <p className="text-sm text-muted-foreground">
              {a.file_name}{attached ? ' · original file attached' : ''}
              {a.lecture_from != null ? ` · uses notes of lectures ${a.lecture_from}–${a.lecture_to}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {!a.requirements.length
              ? <Button disabled={busy} onClick={() => solve('read')}>Solve</Button>
              : <>
                <Button variant="outline" disabled={busy} onClick={() => solve('read')}>Start again</Button>
                <Button variant="outline" disabled={busy} onClick={() => solve('write')}>{a.markdown ? 'Rewrite solution' : 'Write solution'}</Button>
                {a.markdown && <Button variant="outline" disabled={busy} onClick={() => solve('check')}>Check again</Button>}
              </>}
            <Button variant="ghost" className="text-muted-foreground" disabled={busy} onClick={() => setConfirmDelete(true)}>Delete</Button>
          </div>
        </div>
      </div>

      {running && (
        <div className="flex items-center gap-3 rounded-xl border bg-muted/40 p-3 text-sm">
          <span className="size-2 animate-pulse rounded-full bg-primary" />
          {STEP_LABEL[running]}
        </div>
      )}
      {error && <p className="rounded-xl border border-destructive/40 p-3 text-sm text-destructive">{error} Press the button again to retry; finished steps are kept.</p>}

      {a.requirements.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Instructions found in the assignment ({a.requirements.length})</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {a.notes && <p className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-2 text-sm">{a.notes}</p>}
            <ol className="space-y-1.5 text-sm">
              {a.requirements.map((r, i) => {
                const problem = unmet.get(i + 1);
                const mark = !c || r.kind === 'submission' ? '•' : problem ? '✗' : '✓';
                return (
                  <li key={i} className="flex gap-2">
                    <span className={`w-4 shrink-0 text-center ${mark === '✗' ? 'text-destructive' : mark === '✓' ? 'text-green-600 dark:text-green-400' : 'text-muted-foreground'}`}>{mark}</span>
                    <span className="min-w-0">
                      <span className="mr-1 text-muted-foreground">{i + 1}.</span>{r.text}
                      <Badge variant="outline" className="ml-2 align-middle">{KIND_LABEL[r.kind]}</Badge>
                      {problem && <span className="block text-destructive">{problem}</span>}
                    </span>
                  </li>
                );
              })}
            </ol>
          </CardContent>
        </Card>
      )}

      {c && (
        <Card>
          <CardHeader><CardTitle>{problemCount(c) ? `Check: ${problemCount(c)} thing(s) still to fix` : 'Check: every instruction met, no copied wording found'}</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            {c.mistakes.length > 0 && (
              <div><p className="font-medium">Possible mistakes</p><ul className="list-disc pl-5">{c.mistakes.map(m => <li key={m}>{m}</li>)}</ul></div>
            )}
            {c.copied.length > 0 && (
              <div>
                <p className="font-medium">Wording that matches your course material</p>
                <ul className="list-disc pl-5">{c.copied.map((p, i) => <li key={i}>“{p.text}” <span className="text-muted-foreground">({p.source})</span></li>)}</ul>
              </div>
            )}
            {c.placeholders.length > 0 && (
              <div>
                <p className="font-medium">You need to fill these in (highlighted yellow in the Word file)</p>
                <ul className="list-disc pl-5">{c.placeholders.map((p, i) => <li key={i}>{p}</li>)}</ul>
              </div>
            )}
            {submission.length > 0 && (
              <div>
                <p className="font-medium">Before you submit</p>
                <ul className="list-disc pl-5">{submission.map((r, i) => <li key={i}>{r.text}</li>)}</ul>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              The copy check compares the solution with every handout, transcript, past paper and note in this course. It cannot search the internet,
              and code is not compared. Read the solution yourself before submitting so you can explain it.
            </p>
          </CardContent>
        </Card>
      )}

      {a.markdown && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle>Solution</CardTitle>
            {!editing && <Button variant="outline" size="sm" disabled={busy} onClick={() => { setDraft(a.markdown ?? ''); setEditing(true); }}>Edit</Button>}
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-end gap-3 rounded-lg border p-3">
              <label className="space-y-1 text-sm">
                <span className="block text-muted-foreground">File name</span>
                <Input value={fileName} onChange={e => setFileName(e.target.value)} className="w-56" />
              </label>
              <label className="space-y-1 text-sm">
                <span className="block text-muted-foreground">Font</span>
                <select value={font} onChange={e => setFont(e.target.value)} className="h-8 rounded-lg border border-input bg-transparent px-2 text-sm">
                  {FONTS.map(f => <option key={f}>{f}</option>)}
                </select>
              </label>
              <label className="space-y-1 text-sm">
                <span className="block text-muted-foreground">Size</span>
                <select value={size} onChange={e => setSize(Number(e.target.value))} className="h-8 rounded-lg border border-input bg-transparent px-2 text-sm">
                  {[11, 12, 14].map(s => <option key={s} value={s}>{s} pt</option>)}
                </select>
              </label>
              <Button onClick={download} disabled={exporting || busy || editing}>{exporting ? 'Making the Word file…' : 'Download .docx'}</Button>
            </div>
            {editing ? (
              <div className="space-y-2">
                <Textarea className="min-h-96 font-mono text-xs" value={draft} onChange={e => setDraft(e.target.value)} />
                <div className="flex gap-2">
                  <Button onClick={saveEdit} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
                  <Button variant="outline" onClick={() => setEditing(false)}>Cancel</Button>
                </div>
                <p className="text-xs text-muted-foreground">After editing, press “Check again” to re-check the instructions and copied wording.</p>
              </div>
            ) : (
              <Markdown>{a.markdown}</Markdown>
            )}
          </CardContent>
        </Card>
      )}

      <details className="rounded-xl border p-3 text-sm">
        <summary className="cursor-pointer text-muted-foreground">The assignment as read from the file</summary>
        <pre className="mt-2 max-h-[32rem] overflow-auto text-xs whitespace-pre-wrap">{a.instructions}</pre>
      </details>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this assignment?</DialogTitle>
            <DialogDescription>The uploaded file and the solution are removed. This cannot be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button variant="destructive" onClick={remove}>Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
