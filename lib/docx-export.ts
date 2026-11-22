'use client';

import {
  AlignmentType, BorderStyle, PageOrientation, Document, ExternalHyperlink, HeadingLevel, ImageRun, Packer, Paragraph,
  ShadingType, Table, TableCell, TableRow, TextRun, WidthType, type ParagraphChild,
} from 'docx';
import type { Root, RootContent, PhrasingContent, List, Table as MdTable } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

// Turns a solution written in Markdown into a Word file in the browser: headings, paragraphs,
// lists, tables, code, formulas (as text with real super/subscripts) and Mermaid diagrams (drawn
// as pictures). [[...]] placeholders are highlighted so the student sees what is left to fill in.

export interface DocxOptions {
  title: string;
  course?: string;
  studentName?: string | null;
  studentId?: string | null;
  font: string;
  size: number;   // points
}

// A4 with 1-inch margins, at 96 px per inch.
const PAGE_WIDTH_PX = 600;
const PAGE_HEIGHT_PX = 820;
const LANDSCAPE_WIDTH_PX = 925;
const LANDSCAPE_HEIGHT_PX = 540;   // leaves room for the caption
const A4 = { width: 11906, height: 16838 };   // twips
const MARGIN = { top: 1440, bottom: 1440, left: 1440, right: 1440 };

type Inline = { bold?: boolean; italics?: boolean; strike?: boolean; code?: boolean };

export async function markdownToDocx(markdown: string, o: DocxOptions): Promise<Blob> {
  const tree = unified().use(remarkParse).use(remarkGfm).use(remarkMath).parse(markdown) as Root;
  const mono = 'Consolas';

  const run = (text: string, s: Inline = {}, extra: Partial<ConstructorParameters<typeof TextRun>[0] & object> = {}) =>
    new TextRun({ text, bold: s.bold, italics: s.italics, strike: s.strike, font: s.code ? mono : undefined, ...extra });

  // Plain text runs, with [[placeholders]] highlighted.
  const textRuns = (text: string, s: Inline): ParagraphChild[] =>
    text.split(/(\[\[[^\]]+\]\])/).filter(Boolean).map(part => /^\[\[.*\]\]$/.test(part)
      ? run(part, { ...s, bold: true }, { highlight: 'yellow' })
      : run(part, s));

  const phrasing = (nodes: PhrasingContent[], s: Inline = {}): ParagraphChild[] => nodes.flatMap((n): ParagraphChild[] => {
    switch (n.type) {
      case 'text': return textRuns(n.value, s);
      case 'strong': return phrasing(n.children, { ...s, bold: true });
      case 'emphasis': return phrasing(n.children, { ...s, italics: true });
      case 'delete': return phrasing(n.children, { ...s, strike: true });
      case 'inlineCode': return [run(n.value, { ...s, code: true })];
      case 'break': return [new TextRun({ break: 1 })];
      case 'link': return [new ExternalHyperlink({ link: n.url, children: [run(plain(n.children), s, { style: 'Hyperlink' })] })];
      case 'image': return [run(`[${n.alt || 'image'}]`, { ...s, italics: true })];
      case 'html': return textRuns(n.value.replace(/<[^>]+>/g, ''), s);
      default:
        if ((n as { type: string }).type === 'inlineMath') return mathRuns((n as unknown as { value: string }).value, s);
        return 'children' in n ? phrasing((n as { children: PhrasingContent[] }).children, s) : [];
    }
  });

  // A diagram too wide for a portrait page gets its own landscape page, so its labels stay readable.
  const sections: { landscape: boolean; children: (Paragraph | Table)[] }[] = [{ landscape: false, children: [] }];
  let blocks = sections[0].children;
  const startSection = (landscape: boolean) => {
    sections.push({ landscape, children: [] });
    blocks = sections[sections.length - 1].children;
  };

  // Cover lines: the solution itself never repeats them.
  blocks.push(new Paragraph({ heading: HeadingLevel.TITLE, alignment: AlignmentType.CENTER, children: [new TextRun({ text: o.title })] }));
  const cover = [
    o.course ? ['Course', o.course] : null,
    o.studentName ? ['Name', o.studentName] : null,
    o.studentId ? ['Student ID', o.studentId] : null,
  ].filter((x): x is string[] => !!x);
  for (const [k, v] of cover) {
    blocks.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `${k}: `, bold: true }), new TextRun({ text: v })] }));
  }
  if (cover.length) blocks.push(new Paragraph({ children: [] }));

  const list = async (l: List, depth: number) => {
    let n = l.start ?? 1;
    for (const item of l.children) {
      let first = true;
      for (const child of item.children) {
        if (child.type === 'list') { await list(child, depth + 1); continue; }
        if (child.type !== 'paragraph') { await block(child, depth + 1); continue; }
        const indent = { left: 360 * (depth + 1), hanging: 360 };
        const children = phrasing(child.children);
        if (item.checked != null && first) children.unshift(run(item.checked ? '☑ ' : '☐ '));
        if (!first) blocks.push(new Paragraph({ indent: { left: 360 * (depth + 1) }, children }));
        else if (l.ordered) blocks.push(new Paragraph({ indent, children: [run(`${n}.\t`), ...children], tabStops: [{ type: 'left', position: 360 * (depth + 1) }] }));
        else blocks.push(new Paragraph({ bullet: { level: Math.min(depth, 8) }, children }));
        first = false;
      }
      n++;
    }
  };

  const table = (t: MdTable) => {
    const cols = Math.max(...t.children.map(r => r.children.length));
    blocks.push(new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: t.children.map((r, ri) => new TableRow({
        tableHeader: ri === 0,
        children: Array.from({ length: cols }, (_, ci) => new TableCell({
          shading: ri === 0 ? { type: ShadingType.CLEAR, fill: 'E7E6E6', color: 'auto' } : undefined,
          children: [new Paragraph({ children: phrasing(r.children[ci]?.children ?? [], { bold: ri === 0 }) })],
        })),
      })),
    }));
    blocks.push(new Paragraph({ children: [] }));
  };

  const code = (value: string) => {
    const lines = value.replace(/\t/g, '    ').split('\n');
    lines.forEach((line, i) => blocks.push(new Paragraph({
      shading: { type: ShadingType.CLEAR, fill: 'F2F2F2', color: 'auto' },
      spacing: { before: i === 0 ? 120 : 0, after: i === lines.length - 1 ? 120 : 0, line: 260 },
      border: i === 0 ? { top: { style: BorderStyle.SINGLE, size: 4, color: 'D0D0D0', space: 4 } } : undefined,
      children: [new TextRun({ text: line || ' ', font: mono, size: 19 })],
    })));
  };

  const block = async (n: RootContent, depth = 0): Promise<void> => {
    switch (n.type) {
      case 'heading': {
        const level = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6][n.depth - 1];
        blocks.push(new Paragraph({ heading: level, children: phrasing(n.children) }));
        return;
      }
      case 'paragraph': blocks.push(new Paragraph({ children: phrasing(n.children), spacing: { after: 120 } })); return;
      case 'list': await list(n, depth); return;
      case 'table': table(n); return;
      case 'thematicBreak':
        blocks.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'A0A0A0', space: 1 } }, children: [] }));
        return;
      case 'blockquote':
        for (const c of n.children) {
          if (c.type === 'paragraph') blocks.push(new Paragraph({ indent: { left: 720 }, children: phrasing(c.children, { italics: true }) }));
          else await block(c, depth);
        }
        return;
      case 'code':
        if (n.lang === 'mermaid') {
          const img = await diagramPng(n.value);
          if (img) {
            const wide = img.width > PAGE_WIDTH_PX * 1.15 && img.width > img.height * 1.4;
            const [maxW, maxH] = wide ? [LANDSCAPE_WIDTH_PX, LANDSCAPE_HEIGHT_PX] : [PAGE_WIDTH_PX, PAGE_HEIGHT_PX];
            const fit = Math.min(1, maxW / img.width, maxH / img.height);
            if (wide) startSection(true);
            blocks.push(new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [new ImageRun({ type: 'png', data: img.data, transformation: { width: Math.round(img.width * fit), height: Math.round(img.height * fit) } })],
            }));
            // The caption under the diagram stays on the landscape page; the next block returns to portrait.
            pendingPortrait = wide;
            return;
          }
        }
        code(n.value);
        return;
      case 'html': if (n.value.replace(/<[^>]+>/g, '').trim()) blocks.push(new Paragraph({ children: textRuns(n.value.replace(/<[^>]+>/g, ''), {}) })); return;
      default:
        if ((n as { type: string }).type === 'math') {
          blocks.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 120, after: 120 }, children: mathRuns((n as unknown as { value: string }).value, { italics: true }) }));
        }
    }
  };

  let pendingPortrait = false;
  for (const n of tree.children) {
    const caption = pendingPortrait && n.type === 'paragraph';
    if (pendingPortrait && !caption) startSection(false);
    pendingPortrait = false;
    await block(n);
    if (caption) startSection(false);
  }

  const doc = new Document({
    creator: o.studentName || undefined,
    title: o.title,
    styles: {
      default: { document: { run: { font: o.font, size: o.size * 2 }, paragraph: { spacing: { line: 276 } } } },
      paragraphStyles: [
        { id: 'Title', name: 'Title', basedOn: 'Normal', next: 'Normal', run: { size: (o.size + 8) * 2, bold: true, font: o.font }, paragraph: { spacing: { after: 160 } } },
        ...[1, 2, 3, 4].map(l => ({
          id: `Heading${l}`, name: `Heading ${l}`, basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run: { size: (o.size + [5, 3, 1, 0][l - 1]) * 2, bold: true, font: o.font, color: '000000' },
          paragraph: { spacing: { before: 240, after: 120 }, keepNext: true },
        })),
      ],
    },
    sections: sections.filter(sec => sec.children.length).map(sec => ({
      properties: { page: { margin: MARGIN, size: { ...A4, orientation: sec.landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT } } },
      children: sec.children,
    })),
  });
  return Packer.toBlob(doc);
}

function plain(nodes: PhrasingContent[]): string {
  return nodes.map(n => ('value' in n ? n.value : 'children' in n ? plain(n.children as PhrasingContent[]) : '')).join('');
}

// ───────────────────────── diagrams ─────────────────────────

// Mermaid → SVG → PNG. Labels are drawn as SVG text (not HTML), which a canvas can paint.
// Returns the picture and its natural size in CSS pixels; the caller fits it to the page.
async function diagramPng(code: string): Promise<{ data: Uint8Array; width: number; height: number } | null> {
  try {
    const { default: mermaid } = await import('mermaid');
    // Tight spacing: the picture is shrunk to the page width, so every pixel saved keeps labels readable.
    mermaid.initialize({
      startOnLoad: false, securityLevel: 'strict', theme: 'default', htmlLabels: false,
      flowchart: { htmlLabels: false, nodeSpacing: 18, rankSpacing: 36, padding: 6, diagramPadding: 4 },
    });
    const id = `docx-${Math.random().toString(36).slice(2)}`;
    const { svg } = await mermaid.render(id, code);
    document.getElementById(`d${id}`)?.remove();

    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const el = doc.documentElement;
    const box = (el.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
    const w = box[2] || parseFloat(el.getAttribute('width') ?? '') || 600;
    const h = box[3] || parseFloat(el.getAttribute('height') ?? '') || 400;
    el.setAttribute('width', String(w));
    el.setAttribute('height', String(h));
    el.removeAttribute('style');   // mermaid sets max-width, which collapses the image when drawn

    const img = new Image();
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(el)], { type: 'image/svg+xml' }));
    try {
      await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error('svg')); img.src = url; });
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(w * scale);
      canvas.height = Math.ceil(h * scale);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/png'));
      if (!blob) return null;
      return { data: new Uint8Array(await blob.arrayBuffer()), width: w, height: h };
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;   // the caller writes the diagram's source as text instead
  }
}

// ───────────────────────── formulas ─────────────────────────

const SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ',
  iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ',
  upsilon: 'υ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ',
  Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠',
  approx: '≈', equiv: '≡', sim: '∼', propto: '∝', infty: '∞', partial: '∂', nabla: '∇', sum: '∑', prod: '∏',
  int: '∫', oint: '∮', in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇', cup: '∪',
  cap: '∩', emptyset: '∅', forall: '∀', exists: '∃', neg: '¬', lnot: '¬', land: '∧', wedge: '∧', lor: '∨', vee: '∨',
  oplus: '⊕', otimes: '⊗', to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', Leftarrow: '⇐',
  leftrightarrow: '↔', Leftrightarrow: '⇔', iff: '⇔', implies: '⇒', mapsto: '↦', uparrow: '↑', downarrow: '↓',
  angle: '∠', degree: '°', circ: '∘', ldots: '…', cdots: '⋯', dots: '…', therefore: '∴', because: '∵',
  log: 'log', ln: 'ln', sin: 'sin', cos: 'cos', tan: 'tan', exp: 'exp', lim: 'lim', max: 'max', min: 'min',
  mod: 'mod', bmod: 'mod', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', langle: '⟨', rangle: '⟩',
  quad: '  ', qquad: '    ', ',': ' ', ';': ' ', ':': ' ', '!': '', ' ': ' ', '{': '{', '}': '}', '%': '%', '&': '&', '_': '_', '#': '#', '\\': '\n',
};

type Piece = { text: string; sup?: boolean; sub?: boolean };

// A small LaTeX reader: enough for assignment formulas (fractions, roots, powers, indices, Greek
// letters and operators). Anything it does not know is kept as written.
function latexPieces(src: string): Piece[] {
  let i = 0;
  const out: Piece[] = [];
  const push = (text: string, mode: Omit<Piece, 'text'>) => {
    const last = out[out.length - 1];
    if (last && !!last.sup === !!mode.sup && !!last.sub === !!mode.sub) last.text += text;
    else out.push({ text, ...mode });
  };

  // Reads one argument: {group} or a single token, returned as flat text.
  const arg = (): string => {
    while (src[i] === ' ') i++;
    if (src[i] === '{') {
      let depth = 0;
      const start = ++i;
      for (; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') { if (depth-- === 0) break; }
      }
      const inner = src.slice(start, i++);
      return latexPieces(inner).map(p => p.text).join('');
    }
    if (src[i] === '\\') {
      const m = src.slice(i).match(/^\\([a-zA-Z]+|.)/)!;
      i += m[0].length;
      return SYMBOLS[m[1]] ?? m[1];
    }
    return src[i++] ?? '';
  };
  const wrap = (s: string) => (s.length > 1 && !/^[\p{L}\p{N}.]+$/u.test(s) ? `(${s})` : s);

  while (i < src.length) {
    const c = src[i];
    if (c === '^' || c === '_') { i++; push(arg(), c === '^' ? { sup: true } : { sub: true }); continue; }
    if (c === '{' || c === '}') { i++; continue; }
    if (c === '&') { i++; push(' ', {}); continue; }
    if (c !== '\\') { push(c, {}); i++; continue; }
    const m = src.slice(i).match(/^\\([a-zA-Z]+|.)/)!;
    i += m[0].length;
    const cmd = m[1];
    if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac') { const a = arg(); const b = arg(); push(`${wrap(a)}/${wrap(b)}`, {}); }
    else if (cmd === 'sqrt') {
      let root = '';
      if (src[i] === '[') { const end = src.indexOf(']', i); root = src.slice(i + 1, end); i = end + 1; }
      push(`${root ? root : ''}√${wrap(arg())}`, {});
    }
    else if (/^(text|mathrm|mathbf|mathit|mathsf|mathtt|operatorname|textbf|textit|boldsymbol|mathcal|mathbb)$/.test(cmd)) push(arg(), {});
    else if (/^(left|right|big|Big|bigg|Bigg|displaystyle|limits|nolimits)$/.test(cmd)) continue;
    else if (cmd === 'overline' || cmd === 'bar') push(`${arg()}̅`, {});
    else if (cmd === 'hat') push(`${arg()}̂`, {});
    else if (cmd === 'vec') push(`${arg()}⃗`, {});
    else if (cmd === 'begin' || cmd === 'end') arg();
    else push(SYMBOLS[cmd] ?? `\\${cmd}`, {});
  }
  return out;
}

function mathRuns(src: string, s: Inline): ParagraphChild[] {
  return latexPieces(src).flatMap(p => p.text.split('\n').map((t, k) => new TextRun({
    text: t, break: k ? 1 : undefined, italics: s.italics, bold: s.bold, superScript: p.sup, subScript: p.sub, font: 'Cambria Math',
  })));
}
