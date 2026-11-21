'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { CoverageRow } from '@/lib/types';
import { cn } from '@/lib/utils';

type Step = 'notes' | 'topics' | 'questions';
const STEP_LABEL: Record<Step, string> = { notes: 'Writing notes…', topics: 'Building topics…', questions: 'Writing questions…' };
const PARALLEL = 3;

// What a lecture still needs, in order. A lecture with no transcript and no notes can't be prepared.
function stepsFor(c: CoverageRow): Step[] | null {
  if (!c.lectureId || (!c.notesId && !c.transcript)) return null;
  const steps: Step[] = [];
  if (!c.notesId) steps.push('notes');
  if (!c.topicsReady) steps.push('topics');
  if (!c.topicsReady || c.questions === 0) steps.push('questions');
  return steps;
}

async function runStep(lectureId: string, step: Step) {
  const res = step === 'notes'
    ? await fetch(`/api/lectures/${lectureId}/notes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    : await fetch(`/api/lectures/${lectureId}/prepare`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ step }) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `${step} failed (HTTP ${res.status})`);
}

export function PreparePanel({ courseId, coverage }: { courseId: string; coverage: CoverageRow[] }) {
  const router = useRouter();
  const [status, setStatus] = useState<Record<number, string>>({});
  const [running, setRunning] = useState(false);

  const missing = coverage.filter(c => stepsFor(c) === null);
  const todo = coverage.filter(c => stepsFor(c)?.length);
  const noHandout = coverage.filter(c => c.lectureId && !c.handout);

  async function prepare(rows: CoverageRow[]) {
    setRunning(true);
    const queue = [...rows];
    const set = (n: number, s: string) => setStatus(prev => ({ ...prev, [n]: s }));
    rows.forEach(r => set(r.lecture, 'Waiting…'));
    await Promise.all(Array.from({ length: PARALLEL }, async () => {
      for (let row = queue.shift(); row; row = queue.shift()) {
        try {
          for (const step of stepsFor(row)!) {
            set(row.lecture, STEP_LABEL[step]);
            await runStep(row.lectureId!, step);
          }
          set(row.lecture, 'Done');
        } catch (err) {
          set(row.lecture, `Error: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }));
    setRunning(false);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-xl border p-4 text-sm">
        {missing.length > 0 ? (
          <p className="font-medium text-destructive">
            {missing.length} lecture{missing.length === 1 ? ' has' : 's have'} no transcript: {missing.map(c => `L${c.lecture}`).join(', ')}.
            Add them, or this exam&apos;s syllabus is not fully covered.
          </p>
        ) : (
          <p className="font-medium text-emerald-700 dark:text-emerald-400">Every lecture in the syllabus has material.</p>
        )}
        {noHandout.length > 0 && (
          <p className="text-muted-foreground">No handout for {noHandout.map(c => `L${c.lecture}`).join(', ')} — notes come from the transcript alone there.</p>
        )}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button onClick={() => prepare(todo)} disabled={running || !todo.length}>
            {running ? 'Preparing…' : todo.length ? `Prepare ${todo.length} lecture${todo.length === 1 ? '' : 's'}` : 'All lectures prepared'}
          </Button>
          {running && <span className="text-muted-foreground">Keep this tab open. Each lecture takes 1–3 minutes; {PARALLEL} run at a time.</span>}
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr><th className="p-2">Lecture</th><th className="p-2">Transcript</th><th className="p-2">Handout</th><th className="p-2">Notes</th><th className="p-2">Topics</th><th className="p-2">Questions</th><th className="p-2">Status</th></tr>
          </thead>
          <tbody>
            {coverage.map(c => {
              const s = status[c.lecture];
              const steps = stepsFor(c);
              return (
                <tr key={c.lecture} className="border-t">
                  <td className="p-2">
                    <Link href={`/courses/${courseId}/lectures/${c.lecture}`} className="font-medium hover:underline">L{c.lecture}</Link>
                    {c.title && <span className="ml-2 text-muted-foreground">{c.title}</span>}
                  </td>
                  <td className="p-2"><Mark ok={c.transcript} /></td>
                  <td className="p-2"><Mark ok={c.handout} optional /></td>
                  <td className="p-2"><Mark ok={!!c.notesId} /></td>
                  <td className="p-2"><Mark ok={c.topicsReady} /></td>
                  <td className="p-2 tabular-nums">{c.questions || '—'}</td>
                  <td className={cn('p-2', s?.startsWith('Error') && 'text-destructive')}>
                    {s ?? (steps === null ? <span className="text-destructive">Needs transcript</span> : steps.length ? 'To prepare' : 'Ready')}
                    {s?.startsWith('Error') && !running && (
                      <Button size="xs" variant="outline" className="ml-2" onClick={() => prepare([c])}>Retry</Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Mark({ ok, optional }: { ok: boolean; optional?: boolean }) {
  return ok
    ? <span className="text-emerald-600 dark:text-emerald-400">✓</span>
    : <span className={optional ? 'text-muted-foreground' : 'text-destructive'}>✗</span>;
}
