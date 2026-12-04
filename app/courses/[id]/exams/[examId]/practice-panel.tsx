'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { isWeak, pickPractice, unseenCount, type Mastery, type Seen } from '@/lib/exam-pick';
import type { BankQuestion, Topic } from '@/lib/types';
import type { Attempt } from './exam-workspace';
import { Explanation, gradeWritten, Options, QuestionHeader, QuestionPrompt, WrittenAnswer } from './question-parts';

type Focus = 'need' | 'weak' | 'must' | 'all' | 'lecture';
type Kind = 'mixed' | 'mcq' | 'written';
interface Result { answer: string; correct: boolean; score?: number; feedback?: string }

const selectCls = 'h-8 rounded-lg border border-input bg-transparent px-2 text-sm';

// Practice from the stored question bank (no generation cost): topics that need work come first,
// questions not seen before come before any repeat, and every answer updates mastery straight away.
export function PracticePanel({ courseId, topics, questions, mastery, seen, record, lectureTitles, topic, clearTopic, presetLecture }: {
  courseId: string; topics: Topic[]; questions: BankQuestion[]; mastery: Mastery; seen: Seen;
  record: (a: Attempt[]) => Promise<void>; lectureTitles: Record<number, string | null>;
  topic: Topic | null; clearTopic: () => void; presetLecture: number | null;
}) {
  const lectures = [...new Set(topics.map(t => t.lecture))].sort((a, b) => a - b);
  // "Practise this lecture" on the Study tab remounts this panel with that lecture chosen.
  const [focus, setFocus] = useState<Focus>(presetLecture === null ? 'need' : 'lecture');
  const [lecture, setLecture] = useState(presetLecture ?? lectures[0] ?? 1);
  const [kind, setKind] = useState<Kind>('mixed');
  const [count, setCount] = useState('20');
  const [session, setSession] = useState<BankQuestion[]>([]);
  const [results, setResults] = useState<Record<string, Result>>({});
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState('');
  const [grading, setGrading] = useState(false);
  const [error, setError] = useState('');

  const titles = new Map(topics.map(t => [t.id, t.title]));
  const inScope = (t: Topic) => topic ? t.id === topic.id
    : focus === 'lecture' ? t.lecture === lecture
    : focus === 'weak' ? isWeak(t, mastery) || !mastery[t.id] : focus === 'must' ? t.importance === 3 : true;
  const scopeTopics = topics.filter(inScope);
  const pool = questions.filter(q => scopeTopics.some(t => t.id === q.topic_id)
    && (kind === 'mixed' || (kind === 'mcq' ? q.type === 'mcq' : q.type !== 'mcq')));

  function start() {
    const n = count === 'all' ? pool.length : Number(count);
    setSession(pickPractice(pool, scopeTopics, mastery, n, seen));
    setResults({});
    setIndex(0);
    setDraft('');
    setError('');
  }

  async function finish(q: BankQuestion, result: Result) {
    setResults(prev => ({ ...prev, [q.id]: result }));
    try {
      await record([{ questionId: q.id, correct: result.correct, score: result.score ?? null, answer: result.answer }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function submitWritten(q: BankQuestion) {
    setGrading(true);
    setError('');
    try {
      const g = await gradeWritten(courseId, q, draft);
      await finish(q, { answer: draft, correct: g.score >= 4, score: g.score, feedback: g.feedback });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setGrading(false);
  }

  if (!questions.length) {
    return <p className="py-12 text-center text-sm text-muted-foreground">No questions yet. Prepare the lectures first.</p>;
  }

  const q = session[index];
  const done = session.length > 0 && index >= session.length;

  if (!session.length || done) {
    const answered = session.map(s => ({ s, r: results[s.id] })).filter(x => x.r);
    const right = answered.filter(x => x.r.correct).length;
    return (
      <Card>
        <CardContent className="space-y-4 pt-2">
          {done && (
            <div className="space-y-1">
              <h2 className="text-lg font-semibold">Session done: {right}/{answered.length} right</h2>
              {answered.some(x => !x.r.correct) && (
                <p className="text-sm text-muted-foreground">
                  To revise: {[...new Set(answered.filter(x => !x.r.correct).map(x => titles.get(x.s.topic_id)))].join(' · ')}
                </p>
              )}
            </div>
          )}
          {topic ? (
            <p className="text-sm">Topic: <strong>{topic.title}</strong> <Button size="xs" variant="ghost" onClick={clearTopic}>Change</Button></p>
          ) : (
            <label className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">Focus</span>
              <select value={focus} onChange={e => setFocus(e.target.value as Focus)} className={selectCls}>
                <option value="need">What needs work most</option>
                <option value="weak">Weak and unpractised topics</option>
                <option value="must">Must-know topics</option>
                <option value="all">Whole syllabus, in turn</option>
                <option value="lecture">One lecture</option>
              </select>
              {focus === 'lecture' && (
                <select aria-label="Lecture" value={lecture} onChange={e => setLecture(Number(e.target.value))} className={`${selectCls} max-w-64`}>
                  {lectures.map(n => <option key={n} value={n}>Lecture {n}{lectureTitles[n] ? `: ${lectureTitles[n]}` : ''}</option>)}
                </select>
              )}
            </label>
          )}
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <span className="text-muted-foreground">Type</span>
              <select value={kind} onChange={e => setKind(e.target.value as Kind)} className={selectCls}>
                <option value="mixed">Mixed</option>
                <option value="mcq">MCQs</option>
                <option value="written">Short and long questions</option>
              </select>
            </label>
            <label className="flex items-center gap-2">
              <span className="text-muted-foreground">Questions</span>
              <select value={count} onChange={e => setCount(e.target.value)} className={selectCls}>
                {['10', '20', '50', '100'].map(c => <option key={c} value={c}>{c}</option>)}
                <option value="all">All {pool.length}</option>
              </select>
            </label>
          </div>
          <p className="text-xs text-muted-foreground">
            {pool.length} questions from {scopeTopics.length} topics · {unseenCount(pool, seen)} you have not seen yet{unseenCount(pool, seen) === 0 && pool.length ? ' (repeats start with the ones you saw longest ago)' : ''}.
          </p>
          <Button onClick={start} disabled={!pool.length}>{done ? 'Practise again' : 'Start practice'}</Button>
        </CardContent>
      </Card>
    );
  }

  const r = results[q.id];
  return (
    <Card>
      <CardContent className="space-y-4 pt-2">
        <div className="h-1 overflow-hidden rounded bg-muted">
          <div className="h-full bg-primary transition-all" style={{ width: `${(index / session.length) * 100}%` }} />
        </div>
        <QuestionHeader q={q} courseId={courseId} topicTitle={titles.get(q.topic_id)} label={`Question ${index + 1} of ${session.length}`} />
        <QuestionPrompt q={q} courseId={courseId} />
        {q.type === 'mcq' ? (
          <Options q={q} picked={r?.answer} reveal={!!r}
            onPick={r ? undefined : o => finish(q, { answer: o, correct: o === q.answer })} />
        ) : (
          <div className="space-y-2">
            <WrittenAnswer q={q} value={r ? r.answer : draft} onChange={setDraft} disabled={!!r || grading} />
            {!r && <Button onClick={() => submitWritten(q)} disabled={grading}>{grading ? 'Grading…' : 'Submit answer'}</Button>}
          </div>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
        {r && <Explanation q={q} courseId={courseId} correct={r.correct} score={r.score} feedback={r.feedback} />}
        <div className="flex gap-2">
          {r && <Button onClick={() => { setIndex(index + 1); setDraft(''); setError(''); }}>{index + 1 < session.length ? 'Next' : 'See results'}</Button>}
          <Button variant="ghost" onClick={() => setIndex(session.length)}>End session</Button>
        </div>
      </CardContent>
    </Card>
  );
}
