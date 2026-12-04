import type { BankQuestion, Topic } from '@/lib/types';

export type Mastery = Record<string, { pct: number; attempts: number }>;
/** When each question was last answered (ms since epoch); never-answered questions are absent. */
export type Seen = Record<string, number>;

// Questions never answered come first (in the order given), then the ones answered longest ago,
// so every new session or paper shows different questions until the whole pool has been seen.
export function freshFirst<T extends { id: string }>(items: T[], seen: Seen) {
  const fresh = items.filter(q => !seen[q.id]);
  const old = items.filter(q => seen[q.id]).sort((a, b) => seen[a.id] - seen[b.id]);
  return [...fresh, ...old];
}

export const unseenCount = (items: { id: string }[], seen: Seen) => items.filter(q => !seen[q.id]).length;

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
// session covers many topics instead of draining one. Unseen questions are used up before any repeat.
export function pickPractice(questions: BankQuestion[], topics: Topic[], mastery: Mastery, count: number, seen: Seen = {}) {
  const order = [...topics].sort((a, b) => need(b, mastery) - need(a, mastery) + (Math.random() - 0.5) * 0.3);
  const roundRobin = (pool: BankQuestion[], n: number) => {
    const byTopic = new Map<string, BankQuestion[]>();
    for (const q of pool) byTopic.set(q.topic_id, [...(byTopic.get(q.topic_id) ?? []), q]);
    const live = order.filter(t => byTopic.has(t.id));
    const picked: BankQuestion[] = [];
    while (picked.length < n && live.some(t => byTopic.get(t.id)!.length)) {
      for (const t of live) {
        const q = byTopic.get(t.id)!.shift();
        if (q) picked.push(q);
        if (picked.length === n) break;
      }
    }
    return picked;
  };
  const ordered = freshFirst(shuffle(questions), seen);
  const fresh = roundRobin(ordered.filter(q => !seen[q.id]), count);
  return [...fresh, ...roundRobin(ordered.filter(q => seen[q.id]), count - fresh.length)];
}

// Mock exam: a paper like VU's, drawn across the syllabus. Must-know topics are three times as
// likely as background ones, no topic gets two questions of one type while others have none, and
// questions not seen before are used first, so each new paper is different from the last.
export function pickPaper(questions: BankQuestion[], topics: Topic[], counts: Record<BankQuestion['type'], number>, seen: Seen = {}) {
  const importance = new Map(topics.map(t => [t.id, t.importance]));
  const spread = (pool: BankQuestion[]) => {
    const used = new Set<string>();
    const first = pool.filter(q => !used.has(q.topic_id) && used.add(q.topic_id));
    return [...first, ...pool.filter(q => !first.includes(q))];
  };
  const paper: BankQuestion[] = [];
  for (const type of ['mcq', 'short', 'long'] as const) {
    const pool = freshFirst(questions.filter(q => q.type === type)
      .map(q => ({ q, key: Math.random() ** (1 / (importance.get(q.topic_id) ?? 1)) }))  // weighted random order
      .sort((a, b) => b.key - a.key).map(x => x.q), seen);
    const ordered = [...spread(pool.filter(q => !seen[q.id])), ...spread(pool.filter(q => seen[q.id]))];
    paper.push(...ordered.slice(0, counts[type]).sort((a, b) => a.lecture - b.lecture));
  }
  return paper;
}

// A written answer graded 1-5 earns that share of its marks (1 = nothing, 5 = full marks).
export const marksFor = (q: BankQuestion, score: number) => Math.round(((score - 1) / 4) * q.marks * 2) / 2;
