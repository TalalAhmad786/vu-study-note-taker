'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { marksFor, pickPaper, unseenCount, type Seen } from '@/lib/exam-pick';
import type { BankQuestion, Exam, Topic } from '@/lib/types';
import type { Attempt } from './exam-workspace';
import { Explanation, gradeWritten, Options, QuestionHeader, QuestionPrompt, TYPE_LABEL, WrittenAnswer } from './question-parts';

interface Graded { correct: boolean; marks: number; score?: number; feedback?: string }

// Starting points only; every number can be changed before the paper is drawn.
const DEFAULTS = {
  midterm: { mcq: 20, short: 4, long: 2, minutes: 60 },
  final: { mcq: 40, short: 6, long: 4, minutes: 120 },
  custom: { mcq: 20, short: 4, long: 2, minutes: 60 },
};
const GRADE_PARALLEL = 4;

// A timed paper in VU's shape, from the whole syllabus or a range of lectures. Questions not seen
// before are drawn first, so each new paper is different. Answers are hidden until it is submitted
// (or time runs out), then written answers are graded and every answer counts towards topic mastery.
export function MockPanel({ courseId, exam, topics: allTopics, questions: allQuestions, seen, record }: {
  courseId: string; exam: Exam; topics: Topic[]; questions: BankQuestion[]; seen: Seen; record: (a: Attempt[]) => Promise<void>;
}) {
  const lectures = [...new Set(allTopics.map(t => t.lecture))].sort((a, b) => a - b);
  const [range, setRange] = useState({ from: lectures[0] ?? exam.lecture_from, to: lectures[lectures.length - 1] ?? exam.lecture_to });
  const topics = allTopics.filter(t => t.lecture >= range.from && t.lecture <= range.to);
  const questions = allQuestions.filter(q => q.lecture >= range.from && q.lecture <= range.to);
  const [setup, setSetup] = useState(DEFAULTS[exam.kind]);
  const [paper, setPaper] = useState<BankQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [graded, setGraded] = useState<Record<string, Graded> | null>(null);
  const [phase, setPhase] = useState<'setup' | 'sitting' | 'grading' | 'result'>('setup');
  const [endsAt, setEndsAt] = useState(0);
  const [now, setNow] = useState(0);
  const [error, setError] = useState('');
  const submitting = useRef(false);

  const available = { mcq: 0, short: 0, long: 0 };
  for (const q of questions) available[q.type]++;
  const titles = new Map(topics.map(t => [t.id, t.title]));

  // The timer submits the paper when time runs out, using the latest answers.
  const submitLatest = useRef<() => void>(() => {});
  useEffect(() => { submitLatest.current = () => void submit(); });
  useEffect(() => {
    if (phase !== 'sitting') return;
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= endsAt) submitLatest.current();
    }, 1000);
    return () => clearInterval(timer);
  }, [phase, endsAt]);

  function start() {
    const p = pickPaper(questions, topics, {
      mcq: Math.min(setup.mcq, available.mcq), short: Math.min(setup.short, available.short), long: Math.min(setup.long, available.long),
    }, seen);
    setPaper(p);
    setAnswers({});
    setGraded(null);
    setError('');
    submitting.current = false;
    setEndsAt(Date.now() + setup.minutes * 60_000);
    setNow(Date.now());
    setPhase('sitting');
    window.scrollTo({ top: 0 });
  }

  async function submit() {
    if (submitting.current) return;
    submitting.current = true;
    setPhase('grading');
    const result: Record<string, Graded> = {};
    for (const q of paper.filter(x => x.type === 'mcq')) {
      const correct = answers[q.id] === q.answer;
      result[q.id] = { correct, marks: correct ? 1 : 0 };
    }
    const written = paper.filter(x => x.type !== 'mcq');
    const queue = [...written];
    await Promise.all(Array.from({ length: GRADE_PARALLEL }, async () => {
      for (let q = queue.shift(); q; q = queue.shift()) {
        const answer = answers[q.id]?.trim() ?? '';
        if (!answer) { result[q.id] = { correct: false, marks: 0, score: 1, feedback: 'Not answered.' }; continue; }
        try {
          const g = await gradeWritten(courseId, q, answer);
          result[q.id] = { correct: g.score >= 4, marks: marksFor(q, g.score), score: g.score, feedback: g.feedback };
        } catch (err) {
          result[q.id] = { correct: false, marks: 0, feedback: `Could not grade: ${err instanceof Error ? err.message : err}` };
        }
      }
    }));
    setGraded(result);
    setPhase('result');
    window.scrollTo({ top: 0 });
    try {
      // Ungraded answers (a grading error) don't count towards mastery.
      await record(paper.filter(q => result[q.id].score !== undefined || q.type === 'mcq').map(q => ({
        questionId: q.id, correct: result[q.id].correct, score: result[q.id].score ?? null, answer: answers[q.id] ?? null,
      })));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const left = Math.max(0, endsAt - now);

  if (!allQuestions.length) {
    return <p className="py-12 text-center text-sm text-muted-foreground">No questions yet. Prepare the lectures first.</p>;
  }

  if (phase === 'setup') {
    const total = Math.min(setup.mcq, available.mcq) + Math.min(setup.short, available.short) * 3 + Math.min(setup.long, available.long) * 5;
    return (
      <Card>
        <CardContent className="space-y-4 pt-2">
          <p className="text-sm text-muted-foreground">A paper drawn from the lectures you choose; must-know topics come up most, and questions you have not seen come first, so every paper is new. Answers are shown after you submit.</p>
          <div className="flex flex-wrap items-end gap-3 text-sm">
            {(['from', 'to'] as const).map(k => (
              <label key={k} className="space-y-1">
                <span className="block text-muted-foreground">{k === 'from' ? 'From lecture' : 'To lecture'}</span>
                <select value={range[k]} className="h-8 rounded-lg border border-input bg-transparent px-2"
                  onChange={e => {
                    const v = Number(e.target.value);
                    setRange(k === 'from' ? { from: v, to: Math.max(v, range.to) } : { from: Math.min(v, range.from), to: v });
                  }}>
                  {lectures.map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            ))}
            <Button size="sm" variant="ghost" onClick={() => setRange({ from: lectures[0], to: lectures[lectures.length - 1] })}>Whole syllabus</Button>
          </div>
          <div className="flex flex-wrap gap-4">
            {(['mcq', 'short', 'long'] as const).map(t => (
              <label key={t} className="space-y-1 text-sm">
                <span className="block text-muted-foreground">{TYPE_LABEL[t]}s (of {available[t]})</span>
                <Input type="number" min={0} max={available[t]} value={Math.min(setup[t], available[t])} className="w-24"
                  onChange={e => setSetup({ ...setup, [t]: Math.min(available[t], Math.max(0, Number(e.target.value))) })} />
              </label>
            ))}
            <label className="space-y-1 text-sm">
              <span className="block text-muted-foreground">Minutes</span>
              <Input type="number" min={1} value={setup.minutes} className="w-24"
                onChange={e => setSetup({ ...setup, minutes: Math.max(1, Number(e.target.value)) })} />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">About {total} marks · {unseenCount(questions, seen)} of {questions.length} questions in lectures {range.from}–{range.to} not seen yet.</p>
          <Button onClick={start} disabled={!questions.length || (!setup.mcq && !setup.short && !setup.long)}>Start mock exam</Button>
        </CardContent>
      </Card>
    );
  }

  if (phase === 'result' && graded) {
    const got = paper.reduce((s, q) => s + graded[q.id].marks, 0);
    const outOf = paper.reduce((s, q) => s + q.marks, 0);
    const weak = [...new Set(paper.filter(q => !graded[q.id].correct).map(q => titles.get(q.topic_id)))];
    return (
      <div className="space-y-4">
        <Card>
          <CardContent className="space-y-3 pt-2">
            <h2 className="text-lg font-semibold">Result: {got}/{outOf} marks ({outOf ? Math.round((100 * got) / outOf) : 0}%)</h2>
            {weak.length > 0 && <p className="text-sm text-muted-foreground">Revise: {weak.join(' · ')}</p>}
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button variant="outline" onClick={() => setPhase('setup')}>New mock exam</Button>
          </CardContent>
        </Card>
        {paper.map((q, i) => (
          <Card key={q.id}>
            <CardContent className="space-y-3 pt-2">
              <QuestionHeader q={q} courseId={courseId} topicTitle={titles.get(q.topic_id)} label={`Q${i + 1}`} />
              <QuestionPrompt q={q} courseId={courseId} />
              {q.type === 'mcq'
                ? <Options q={q} picked={answers[q.id]} reveal />
                : <p className="text-sm whitespace-pre-wrap"><span className="text-muted-foreground">Your answer:</span> {answers[q.id] || <em>none</em>}</p>}
              <Explanation q={q} courseId={courseId} correct={graded[q.id].correct} score={graded[q.id].score}
                feedback={graded[q.id].feedback} marks={q.type === 'mcq' ? undefined : graded[q.id].marks} />
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  const answered = paper.filter(q => answers[q.id]?.trim()).length;
  return (
    <div className="space-y-4">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 rounded-xl border bg-background/95 p-3 backdrop-blur">
        <span className={`font-mono text-lg tabular-nums ${left < 5 * 60_000 ? 'text-destructive' : ''}`}>
          {Math.floor(left / 60_000)}:{String(Math.floor((left % 60_000) / 1000)).padStart(2, '0')}
        </span>
        <span className="text-sm text-muted-foreground">{answered}/{paper.length} answered</span>
        <Button className="ml-auto" onClick={submit} disabled={phase === 'grading'}>
          {phase === 'grading' ? 'Grading…' : 'Submit paper'}
        </Button>
      </div>
      {paper.map((q, i) => (
        <Card key={q.id}>
          <CardContent className="space-y-3 pt-2">
            <QuestionHeader q={q} courseId={courseId} label={`Q${i + 1}`} />
            <QuestionPrompt q={q} courseId={courseId} />
            {q.type === 'mcq'
              ? <Options q={q} picked={answers[q.id]} reveal={false}
                onPick={phase === 'sitting' ? o => setAnswers(a => ({ ...a, [q.id]: o })) : undefined} />
              : <WrittenAnswer q={q} value={answers[q.id] ?? ''} disabled={phase !== 'sitting'}
                onChange={v => setAnswers(a => ({ ...a, [q.id]: v }))} />}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
