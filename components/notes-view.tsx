'use client';

import { useEffect, useRef, useState } from 'react';
import { Markdown } from '@/components/markdown';
import type { ExamAlert } from '@/lib/types';

// Notes markdown with a sticky "Exam alerts" card; each alert jumps to its spot in the notes.
// Once the reader scrolls into the notes the card shrinks to a one-line bar so it doesn't cover
// diagrams; "Show" opens it again.
export function NotesView({ markdown, examAlerts, courseId }: { markdown: string; examAlerts: ExamAlert[]; courseId: string }) {
  const body = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => {
      setScrolled(!entry.isIntersecting);
      if (entry.isIntersecting) setExpanded(false);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const collapsed = scrolled && !expanded;

  function jump(alert: ExamAlert) {
    const root = body.current;
    if (!root) return;
    const probe = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 40);
    const needles = [probe(alert.quote), probe(alert.point)].filter(n => n.length > 8);
    const section = root.querySelector('#exam-alerts');
    const candidates = Array.from(root.querySelectorAll('li, p'));
    // Prefer matches inside the Exam alerts section, then anywhere in the notes.
    const inSection = section ? candidates.filter(el => section.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) : [];
    const find = (els: Element[]) => els.find(el => {
      const t = (el.textContent ?? '').toLowerCase().replace(/\s+/g, ' ');
      return needles.some(n => t.includes(n));
    });
    const target = find(inSection) ?? find(candidates) ?? section;
    if (!target) return;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target.classList.remove('flash');
    void (target as HTMLElement).offsetWidth;
    target.classList.add('flash');
    setExpanded(false);
  }

  return (
    <div className="space-y-4">
      <div ref={sentinel} aria-hidden className="h-px" />
      {examAlerts.length > 0 && (
        <div className="sticky top-2 z-10 rounded-xl border border-amber-300/60 bg-amber-50/95 p-3 shadow-sm backdrop-blur dark:border-amber-500/30 dark:bg-amber-950/80 print:static print:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-amber-900 dark:text-amber-200">Exam alerts</h3>
            <span className="flex items-center gap-2 text-xs text-amber-800/70 dark:text-amber-300/70">
              {examAlerts.length} flagged by the instructor
              {scrolled && (
                <button type="button" onClick={() => setExpanded(!expanded)} className="font-medium text-amber-900 hover:underline dark:text-amber-200 print:hidden">
                  {expanded ? 'Hide' : 'Show'}
                </button>
              )}
            </span>
          </div>
          <ol className={`mt-1.5 max-h-56 list-decimal space-y-1 overflow-y-auto pl-5 text-sm text-amber-950 dark:text-amber-100 print:block print:max-h-none ${collapsed ? 'hidden' : ''}`}>
            {examAlerts.map((a, i) => (
              <li key={i}>
                <button type="button" onClick={() => jump(a)} className="text-left align-top hover:underline">
                  {a.point}
                  {a.handout_ref && <span className="ml-1 text-xs text-amber-800/80 dark:text-amber-300/80">(Handout {a.handout_ref})</span>}
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
      <div ref={body}>
        <Markdown courseId={courseId}>{markdown}</Markdown>
      </div>
    </div>
  );
}
