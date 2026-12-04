'use client';

import { useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { isWeak, type Mastery, type Seen } from '@/lib/exam-pick';
import type { BankQuestion, CoverageRow, Exam, Topic } from '@/lib/types';
import { PreparePanel } from './prepare-panel';
import { StudyPanel } from './study-panel';
import { PracticePanel } from './practice-panel';
import { MockPanel } from './mock-panel';

export interface Attempt { questionId: string; correct: boolean; score: number | null; answer: string | null }

export function ExamWorkspace({ courseId, exam, coverage, topics, questions, initialMastery, initialSeen }: {
  courseId: string; exam: Exam; coverage: CoverageRow[]; topics: Topic[]; questions: BankQuestion[]; initialMastery: Mastery; initialSeen: Seen;
}) {
  const allReady = coverage.every(c => c.topicsReady && c.questions > 0);
  const [tab, setTab] = useState(allReady ? 'study' : 'prepare');
  const [mastery, setMastery] = useState(initialMastery);
  const [seen, setSeen] = useState(initialSeen);
  // What the Practice tab is aimed at when opened from Study: one topic, or one whole lecture.
  const [practiseTopic, setPractiseTopic] = useState<Topic | null>(null);
  const [practiseLecture, setPractiseLecture] = useState<number | null>(null);
  const [practiseRun, setPractiseRun] = useState(0);  // remounts Practice when Study sends a lecture
  const titles = Object.fromEntries(coverage.map(c => [c.lecture, c.title]));

  // Saves answers, then folds them into mastery locally so weak topics update without a reload.
  async function record(attempts: Attempt[]) {
    const topicOf = new Map(questions.map(q => [q.id, q.topic_id]));
    const at = Date.now();
    setSeen(prev => ({ ...prev, ...Object.fromEntries(attempts.map(a => [a.questionId, at])) }));
    setMastery(prev => {
      const next = { ...prev };
      for (const a of attempts) {
        const id = topicOf.get(a.questionId)!;
        const m = next[id];
        const n = Math.min((m?.attempts ?? 0) + 1, 5);
        next[id] = { attempts: n, pct: Math.round((((m?.pct ?? 0) * (n - 1)) / 100 + (a.correct ? 1 : 0)) / n * 100) };
      }
      return next;
    });
    for (let i = 0; i < attempts.length; i += 100) {
      const res = await fetch(`/api/courses/${courseId}/attempts`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ attempts: attempts.slice(i, i + 100) }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Could not save your answers');
    }
  }

  const ready = coverage.filter(c => c.topicsReady && c.questions > 0).length;
  const mustKnow = topics.filter(t => t.importance === 3);
  const weak = topics.filter(t => isWeak(t, mastery));
  const practised = topics.filter(t => mastery[t.id]);
  // Readiness: importance-weighted mastery over every topic, counting unpractised topics as 0%.
  const weight = topics.reduce((s, t) => s + t.importance, 0);
  const readiness = weight ? Math.round(topics.reduce((s, t) => s + t.importance * (mastery[t.id]?.pct ?? 0), 0) / weight) : 0;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Lectures prepared" value={`${ready}/${coverage.length}`} />
        <Stat label="Topics" value={String(topics.length)} hint={`${mustKnow.length} must know`} />
        <Stat label="Practised" value={`${practised.length}/${topics.length}`} hint={`${weak.length} weak`} />
        <Stat label="Readiness" value={`${readiness}%`} hint={`${questions.length} questions in bank`} />
      </div>

      <Tabs value={tab} onValueChange={v => setTab(String(v))}>
        <TabsList>
          <TabsTrigger value="prepare">Prepare</TabsTrigger>
          <TabsTrigger value="study">Study</TabsTrigger>
          <TabsTrigger value="practice">Practice</TabsTrigger>
          <TabsTrigger value="mock">Mock exam</TabsTrigger>
        </TabsList>
        <TabsContent value="prepare" className="pt-2"><PreparePanel courseId={courseId} coverage={coverage} /></TabsContent>
        <TabsContent value="study" className="pt-2">
          <StudyPanel courseId={courseId} topics={topics} mastery={mastery} lectureTitles={titles}
            onPractise={t => { setPractiseTopic(t); setTab('practice'); }}
            onPractiseLecture={n => { setPractiseLecture(n); setPractiseTopic(null); setPractiseRun(r => r + 1); setTab('practice'); }} />
        </TabsContent>
        <TabsContent value="practice" className="pt-2">
          <PracticePanel key={practiseRun} courseId={courseId} topics={topics} questions={questions} mastery={mastery} seen={seen} record={record}
            lectureTitles={titles} topic={practiseTopic} clearTopic={() => setPractiseTopic(null)}
            presetLecture={practiseLecture} />
        </TabsContent>
        <TabsContent value="mock" className="pt-2">
          <MockPanel courseId={courseId} exam={exam} topics={topics} questions={questions} seen={seen} record={record} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
