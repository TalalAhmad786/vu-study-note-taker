'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Markdown } from '@/components/markdown';
import { isWeak, type Mastery } from '@/lib/exam-pick';
import type { Topic } from '@/lib/types';
import { cn } from '@/lib/utils';

type Filter = 'all' | 'must' | 'weak' | 'new';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All topics' },
  { value: 'must', label: 'Must know' },
  { value: 'weak', label: 'Weak' },
  { value: 'new', label: 'Not practised' },
];

export function ImportanceBadge({ importance }: { importance: number }) {
  const [label, cls] = importance === 3 ? ['Must know', 'bg-amber-500 text-white']
    : importance === 2 ? ['Likely', 'bg-primary/10 text-primary'] : ['Background', 'bg-muted text-muted-foreground'];
  return <span className={cn('rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap', cls)}>{label}</span>;
}

export function MasteryChip({ m }: { m?: { pct: number; attempts: number } }) {
  if (!m) return <span className="text-xs whitespace-nowrap text-muted-foreground">not practised</span>;
  const cls = m.pct >= 80 ? 'text-emerald-600 dark:text-emerald-400' : m.pct >= 60 ? 'text-amber-600' : 'text-destructive';
  return <span className={cn('text-xs font-medium whitespace-nowrap tabular-nums', cls)}>{m.pct}% mastered</span>;
}

// Every topic of the syllabus as readable exam notes, grouped by lecture. "Open all" turns it into
// one continuous book to read instead of the videos.
export function StudyPanel({ courseId, topics, mastery, onPractise }: {
  courseId: string; topics: Topic[]; mastery: Mastery; onPractise: (t: Topic) => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return topics.filter(t =>
      (filter === 'all' || (filter === 'must' && t.importance === 3) || (filter === 'weak' && isWeak(t, mastery)) || (filter === 'new' && !mastery[t.id]))
      && (!q || t.title.toLowerCase().includes(q) || t.markdown.toLowerCase().includes(q)));
  }, [topics, filter, query, mastery]);

  const lectures = [...new Set(shown.map(t => t.lecture))];
  const allOpen = shown.length > 0 && shown.every(t => open.has(t.id));
  const toggle = (id: string) => setOpen(prev => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  if (!topics.length) {
    return <p className="py-12 text-center text-sm text-muted-foreground">No topics yet. Open the Prepare tab and prepare the lectures.</p>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map(f => (
          <Button key={f.value} size="sm" variant={filter === f.value ? 'default' : 'outline'} onClick={() => setFilter(f.value)}>{f.label}</Button>
        ))}
        <Input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search topics…" className="h-7 w-48" />
        <Button size="sm" variant="ghost" className="ml-auto" disabled={!shown.length}
          onClick={() => setOpen(allOpen ? new Set() : new Set(shown.map(t => t.id)))}>
          {allOpen ? 'Close all' : 'Open all'}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{shown.length} of {topics.length} topics</p>

      {lectures.map(n => {
        const group = shown.filter(t => t.lecture === n);
        return (
          <section key={n} className="space-y-2">
            <h3 className="text-sm font-semibold">
              <Link href={`/courses/${courseId}/lectures/${n}`} className="hover:underline">Lecture {n}</Link>
            </h3>
            {group.map(t => (
              <div key={t.id} className="rounded-xl border">
                <button type="button" onClick={() => toggle(t.id)} className="flex w-full flex-wrap items-center gap-2 p-3 text-left hover:bg-muted/40">
                  <span className="text-muted-foreground">{open.has(t.id) ? '▾' : '▸'}</span>
                  <span className="flex-1 font-medium">{t.title}</span>
                  <ImportanceBadge importance={t.importance} />
                  <MasteryChip m={mastery[t.id]} />
                </button>
                {open.has(t.id) && (
                  <div className="space-y-3 border-t px-4 py-3">
                    {t.reason && <p className="text-sm text-muted-foreground italic">{t.reason}</p>}
                    <Markdown courseId={courseId}>{t.markdown}</Markdown>
                    <Button size="sm" variant="outline" onClick={() => onPractise(t)}>Practise this topic</Button>
                  </div>
                )}
              </div>
            ))}
          </section>
        );
      })}
      {!shown.length && <p className="py-8 text-center text-sm text-muted-foreground">No topics match.</p>}
    </div>
  );
}
