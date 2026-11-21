import { anthropic } from '@ai-sdk/anthropic';
import { generateText, Output } from 'ai';
import DOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';
import { z } from 'zod';
import { CHEAP_MODEL } from '@/lib/models';
import { DIAGRAM_REPAIR_SYSTEM } from '@/lib/prompts';
import { fromAiSdkUsage, logUsage, type UsageEntry } from '@/lib/usage';

// Server only. Generated notes draw diagrams as ```mermaid blocks. Each one is checked with Mermaid's own parser
// before anything is saved, so a student never opens a diagram that fails to draw.

const BLOCK = /```mermaid[^\n]*\n([\s\S]*?)```/g;
const ROUNDS = 3;

// Mermaid sanitises labels with DOMPurify, which needs a DOM. Give DOMPurify a private jsdom window
// instead of defining a global `window` that other server code would mistake for a browser.
let loaded: Promise<typeof import('mermaid').default> | null = null;
function mermaid() {
  loaded ??= (async () => {
    Object.assign(DOMPurify, DOMPurify(new JSDOM('').window as unknown as Window & typeof globalThis));
    const m = (await import('mermaid')).default;
    m.initialize({ startOnLoad: false, securityLevel: 'strict' });
    return m;
  })();
  return loaded;
}

export async function diagramError(code: string) {
  try {
    await (await mermaid()).parse(code);
    return null;
  } catch (err) {
    return (err instanceof Error ? err.message : String(err)).split('\n').slice(0, 4).join('\n');
  }
}

const Fixes = z.object({ diagrams: z.array(z.object({ number: z.number(), code: z.string() })) });

// Repairs every diagram in `markdown` that fails to parse. Claude fixes only the syntax; a diagram
// still broken after a few rounds is kept as text under a note, so its content is never lost.
export async function repairDiagrams(markdown: string, usage: Omit<UsageEntry, 'model'>) {
  let md = markdown;
  for (let round = 0; round < ROUNDS; round++) {
    const blocks = [...md.matchAll(BLOCK)].map(m => m[1]);
    const broken = (await Promise.all(blocks.map(async (code, i) => ({ i, code, error: await diagramError(code) }))))
      .filter(b => b.error);
    if (!broken.length) return md;

    const { output, usage: u } = await generateText({
      model: anthropic(CHEAP_MODEL),
      output: Output.object({ schema: Fixes }),
      instructions: DIAGRAM_REPAIR_SYSTEM,
      prompt: broken.map(b => `<diagram number="${b.i}">\n${b.code}\n</diagram>\n<error>\n${b.error}\n</error>`).join('\n\n'),
      maxOutputTokens: 16000,
      providerOptions: { anthropic: { effort: 'low' } },
    });
    await logUsage({ ...usage, model: CHEAP_MODEL, ...fromAiSdkUsage(u) });
    const fixes = new Map(output.diagrams.map(d => [d.number, d.code.replace(/^```(mermaid)?\s*|```\s*$/g, '').trim()]));
    let n = 0;
    md = md.replace(BLOCK, whole => {
      const fix = fixes.get(n++);
      return fix ? `\`\`\`mermaid\n${fix}\n\`\`\`` : whole;
    });
  }

  // Still failing: show the diagram's source as text so the student keeps the structure and labels.
  const codes = [...md.matchAll(BLOCK)].map(m => m[1]);
  const errors = await Promise.all(codes.map(diagramError));
  let n = 0;
  return md.replace(BLOCK, whole => errors[n++]
    ? `> This diagram could not be drawn automatically; its parts and labels are listed below.\n\n${whole.replace(/^```mermaid/, '```text')}`
    : whole);
}
