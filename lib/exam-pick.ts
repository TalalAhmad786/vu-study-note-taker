import type { BankQuestion, Topic } from '@/lib/types';

export type Mastery = Record<string, { pct: number; attempts: number }>;

// A topic needs work when it is important and not yet answered well; never-practised counts as 0%.
export function need(topic: Topic, mastery: Mastery) {
  return topic.importance * (1 - (mastery[topic.id]?.pct ?? 0) / 100);
}

export const isWeak = (topic: Topic, mastery: Mastery) => (mastery[topic.id]?.pct ?? 100) < 60;

function shuffle<T>(items: T[]) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Practice: questions from the topics that need the most work, one topic at a time in turn so a
// session covers many topics instead of draining one.
export function pickPractice(questions: BankQuestion[], topics: Topic[], mastery: Mastery, count: number) {
  const byTopic = new Map<string, BankQuestion[]>();
  for (const q of shuffle(questions)) byTopic.set(q.topic_id, [...(byTopic.get(q.topic_id) ?? []), q]);
  const order = [...topics].filter(t => byTopic.has(t.id))
    .sort((a, b) => need(b, mastery) - need(a, mastery) + (Math.random() - 0.5) * 0.3);
  const picked: BankQuestion[] = [];
  while (picked.length < count && order.some(t => byTopic.get(t.id)!.length)) {
    for (const t of order) {
      const q = byTopic.get(t.id)!.shift();
      if (q) picked.push(q);
      if (picked.length === count) break;
    }
  }
  return picked;
}

// Mock exam: a paper like VU's, drawn across the whole syllabus. Must-know topics are three times
// as likely as background ones, and no topic gets two questions of one type while others have none.
export function pickPaper(questions: BankQuestion[], topics: Topic[], counts: Record<BankQuestion['type'], number>) {
  const importance = new Map(topics.map(t => [t.id, t.importance]));
  const paper: BankQuestion[] = [];
  for (const type of ['mcq', 'short', 'long'] as const) {
    const pool = questions.filter(q => q.type === type)
      .map(q => ({ q, key: Math.random() ** (1 / (importance.get(q.topic_id) ?? 1)) }))  // weighted random order
      .sort((a, b) => b.key - a.key).map(x => x.q);
    const used = new Set<string>();
    const first = pool.filter(q => !used.has(q.topic_id) && used.add(q.topic_id));
    const rest = pool.filter(q => !first.includes(q));
    paper.push(...[...first, ...rest].slice(0, counts[type]).sort((a, b) => a.lecture - b.lecture));
  }
  return paper;
}

// A written answer graded 1-5 earns that share of its marks (1 = nothing, 5 = full marks).
export const marksFor = (q: BankQuestion, score: number) => Math.round(((score - 1) / 4) * q.marks * 2) / 2;
