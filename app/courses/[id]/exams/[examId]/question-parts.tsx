'use client';

import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Markdown } from '@/components/markdown';
import { Textarea } from '@/components/ui/textarea';
import type { BankQuestion } from '@/lib/types';
import { cn } from '@/lib/utils';

export const TYPE_LABEL: Record<BankQuestion['type'], string> = { mcq: 'MCQ', short: 'Short question', long: 'Long question' };

// Written answers go to the existing grader: 1-5 plus one line of feedback.
export async function gradeWritten(courseId: string, q: BankQuestion, answer: string) {
  const res = await fetch(`/api/courses/${courseId}/quiz/grade`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: q.prompt, modelAnswer: q.answer, studentAnswer: answer }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? 'Grading failed');
  return data as { score: number; feedback: string };
}

export function QuestionHeader({ q, courseId, topicTitle, label }: { q: BankQuestion; courseId: string; topicTitle?: string; label: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span>{label}</span>
      <Link href={`/courses/${courseId}/lectures/${q.lecture}`} className="rounded bg-primary/10 px-1.5 font-medium text-primary">L{q.lecture}</Link>
      <Badge variant="outline">{TYPE_LABEL[q.type]} · {q.marks} mark{q.marks === 1 ? '' : 's'}</Badge>
      {topicTitle && <span className="truncate">{topicTitle}</span>}
    </div>
  );
}

export function QuestionPrompt({ q, courseId }: { q: BankQuestion; courseId: string }) {
  return <Markdown courseId={courseId} className="prose-p:my-1 text-base font-medium">{q.prompt}</Markdown>;
}

// MCQ options; after `reveal` the right option turns green and a wrong pick red.
export function Options({ q, picked, reveal, onPick }: { q: BankQuestion; picked?: string; reveal: boolean; onPick?: (o: string) => void }) {
  return (
    <div className="grid gap-2">
      {q.options!.map((o, i) => {
        const isAnswer = o === q.answer;
        return (
          <button key={i} type="button" disabled={!onPick} onClick={() => onPick?.(o)}
            className={cn('rounded-lg border px-3 py-2 text-left text-sm transition-colors',
              onPick && 'hover:bg-muted',
              !reveal && picked === o && 'border-primary bg-primary/10',
              reveal && isAnswer && 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40',
              reveal && picked === o && !isAnswer && 'border-destructive bg-destructive/10')}>
            <span className="mr-2 font-mono text-muted-foreground">{String.fromCharCode(65 + i)}.</span>{o}
          </button>
        );
      })}
    </div>
  );
}

export function WrittenAnswer({ q, value, onChange, disabled }: { q: BankQuestion; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <Textarea value={value} onChange={e => onChange(e.target.value)} disabled={disabled}
      placeholder={q.type === 'long' ? 'Write your answer (aim for every mark-earning point)…' : 'Write your answer…'}
      className={q.type === 'long' ? 'min-h-48' : 'min-h-28'} />
  );
}

export function Explanation({ q, courseId, correct, score, feedback, marks }: {
  q: BankQuestion; courseId: string; correct: boolean; score?: number; feedback?: string; marks?: number;
}) {
  return (
    <div className={cn('space-y-2 rounded-lg p-3 text-sm', correct ? 'bg-emerald-50 dark:bg-emerald-950/40' : 'bg-amber-50 dark:bg-amber-950/40')}>
      <p className="font-medium">
        {q.type === 'mcq' ? (correct ? 'Correct' : 'Not quite') : `Score ${score}/5${marks !== undefined ? ` · ${marks}/${q.marks} marks` : ''}`}
      </p>
      {feedback && <p>{feedback}</p>}
      {q.type === 'mcq'
        ? !correct && <p><span className="text-muted-foreground">Answer:</span> {q.answer}</p>
        : <div><p className="text-muted-foreground">Model answer:</p><Markdown courseId={courseId}>{q.answer}</Markdown></div>}
      <p className="text-muted-foreground">{q.explanation}</p>
    </div>
  );
}
