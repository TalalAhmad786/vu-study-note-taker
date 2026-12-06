'use client';

// Reads the diagrams and images in an uploaded file with Claude, so notes can include and redraw them.
//   1. Every page or slide becomes a picture: PDFs are rendered with pdf.js; Office files are first
//      converted to PDF by the parser service (LibreOffice). If that service is not running, the
//      pictures embedded in a .pptx are used instead. An image upload is used as it is.
//   2. Pictures go to /api/courses/[id]/diagrams a few at a time; Claude returns a description and,
//      where it can be drawn, a Mermaid redraw of each figure.
//   3. Each "[Figure on Slide N: …]" block goes right after that slide's text, so it reaches the
//      notes, Q&A and exam prep together with the slide.

import { canConvertToPdf, ext, loadPdfjs, officeToPdf, SLIDE_EXTS, type Progress } from '@/lib/extract';

export const FIGURE_EXTS = new Set(['pdf', 'ppt', 'pps', 'pot', 'pptx', 'ppsx', 'potx', 'doc', 'docx', 'png', 'jpg', 'jpeg', 'webp']);
export const canReadFigures = (name: string) => FIGURE_EXTS.has(ext(name));

const WIDTH = 1200;          // px; enough to read slide labels, ~1.5K tokens a picture
const BATCH = 5;             // pictures per request
const MAX_PICTURES = 80;     // per file; long handouts are narrowed to the pages that draw something
const PARALLEL = 2;

interface Picture { label: string; data: string }

export interface FigureResult { text: string; figures: number; pictures: number; warnings: string[] }

export async function addFigures(file: File, text: string, courseId: string, onProgress: Progress): Promise<FigureResult> {
  const warnings: string[] = [];
  const pictures = await picturesOf(file, onProgress, warnings);
  if (!pictures.length) return { text, figures: 0, pictures: 0, warnings };

  const batches: Picture[][] = [];
  for (let i = 0; i < pictures.length; i += BATCH) batches.push(pictures.slice(i, i + BATCH));
  const found: { label: string; markdown: string }[] = [];
  let done = 0;
  onProgress(`Claude is reading the diagrams and images on ${pictures.length} ${pictures.length === 1 ? 'page' : 'pages'}…`);
  const queue = [...batches];
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let b = queue.shift(); b; b = queue.shift()) {
      const res = await fetch(`/api/courses/${courseId}/diagrams`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ images: b }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        warnings.push(`Figures on ${b[0].label}–${b[b.length - 1].label} were not read: ${data.error ?? res.statusText}`);
      } else {
        found.push(...data.diagrams);
      }
      done += b.length;
      onProgress(`Claude is reading the diagrams and images… ${done}/${pictures.length} pages`);
    }
  }));

  const figures = found.reduce((n, f) => n + (f.markdown.match(/^\[Figure on /gm)?.length ?? 0), 0);
  const order = new Map(pictures.map((p, i) => [p.label, i]));
  found.sort((a, b) => (order.get(a.label) ?? 0) - (order.get(b.label) ?? 0));
  return { text: insertFigures(text, found), figures, pictures: pictures.length, warnings };
}

// After the "[Slide 5]" section (up to the next [Slide N]/[Page N] marker); figures whose page has
// no marker in the text (e.g. a Word file) go at the end.
function insertFigures(text: string, found: { label: string; markdown: string }[]) {
  let out = text;
  const leftover: string[] = [];
  for (const f of found) {
    const marker = `[${f.label}]`;
    const at = out.indexOf(`${marker}\n`) >= 0 ? out.indexOf(`${marker}\n`) : (out.endsWith(marker) ? out.length - marker.length : -1);
    if (at < 0) { leftover.push(f.markdown); continue; }
    const next = out.slice(at + marker.length).search(/\n\n\[(Page|Slide) \d+\]/);
    const end = next < 0 ? out.length : at + marker.length + next;
    out = `${out.slice(0, end).trimEnd()}\n\n${f.markdown}${out.slice(end)}`;
  }
  if (leftover.length) out = `${out.trimEnd()}\n\n[Figures in this file]\n\n${leftover.join('\n\n')}`;
  return out;
}

async function picturesOf(file: File, onProgress: Progress, warnings: string[]): Promise<Picture[]> {
  const e = ext(file.name);
  if (['png', 'jpg', 'jpeg', 'webp'].includes(e)) return [{ label: 'Image 1', data: await toJpeg(await bitmap(file)) }];
  const isSlides = SLIDE_EXTS.has(e);
  let pdf: File;
  if (e === 'pdf') pdf = file;
  else if (canConvertToPdf(file.name)) {
    try {
      onProgress(`Rendering ${file.name} for figure reading…`);
      pdf = await officeToPdf(file);
    } catch (err) {
      if (e === 'pptx' || e === 'ppsx' || e === 'potx') {
        warnings.push('The parser service is not running, so only pictures inside the slides were read, not diagrams drawn with PowerPoint shapes.');
        return embeddedSlidePictures(file);
      }
      warnings.push(`Figures were not read: ${err instanceof Error ? err.message : err}`);
      return [];
    }
  } else return [];
  return renderPdf(pdf, isSlides ? 'Slide' : 'Page', onProgress, warnings);
}

async function renderPdf(file: File, unit: 'Slide' | 'Page', onProgress: Progress, warnings: string[]): Promise<Picture[]> {
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  let pages = Array.from({ length: doc.numPages }, (_, i) => i + 1);

  // A long handout: keep the pages that paint an image or draw many shapes; text-only pages have neither.
  if (pages.length > MAX_PICTURES) {
    const drawn: number[] = [];
    for (const n of pages) {
      onProgress(`Looking for figures… page ${n} of ${doc.numPages}`);
      const ops = (await (await doc.getPage(n)).getOperatorList()).fnArray;
      const images = ops.filter(op => op === pdfjs.OPS.paintImageXObject || op === pdfjs.OPS.paintInlineImageXObject).length;
      const paths = ops.filter(op => op === pdfjs.OPS.constructPath).length;
      if (images > 0 || paths >= 12) drawn.push(n);
    }
    if (drawn.length > MAX_PICTURES) {
      warnings.push(`${drawn.length} pages have pictures; only the first ${MAX_PICTURES} were read. Upload the rest separately to read their figures.`);
    }
    pages = drawn.slice(0, MAX_PICTURES);
  }

  const out: Picture[] = [];
  for (const n of pages) {
    onProgress(`Rendering ${unit.toLowerCase()} ${n} of ${doc.numPages}…`);
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: WIDTH / base.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, viewport }).promise;
    out.push({ label: `${unit} ${n}`, data: toBase64(canvas) });
  }
  return out;
}

// Without the parser service: the pictures a .pptx embeds, one per slide that has any.
async function embeddedSlidePictures(file: File): Promise<Picture[]> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const slides = Object.keys(zip.files).map(p => p.match(/^ppt\/slides\/_rels\/slide(\d+)\.xml\.rels$/)?.[1])
    .filter((n): n is string => !!n).map(Number).sort((a, b) => a - b);
  const out: Picture[] = [];
  for (const n of slides) {
    const rels = new DOMParser().parseFromString(await zip.file(`ppt/slides/_rels/slide${n}.xml.rels`)!.async('text'), 'application/xml');
    const targets = Array.from(rels.getElementsByTagName('Relationship'))
      .filter(r => (r.getAttribute('Type') ?? '').endsWith('/image'))
      .map(r => `ppt/${(r.getAttribute('Target') ?? '').replace(/^\.\.\//, '')}`)
      .filter(t => /\.(png|jpe?g|gif|bmp|webp)$/i.test(t));
    for (const t of targets.slice(0, 3)) {
      const f = zip.file(t);
      if (!f) continue;
      try {
        const img = await bitmap(new Blob([await f.async('arraybuffer')]));
        if (img.width < 120 || img.height < 80) continue;   // icons and bullets
        out.push({ label: `Slide ${n}`, data: await toJpeg(img) });
      } catch { /* a format the browser can't decode (e.g. EMF) */ }
      if (out.length >= MAX_PICTURES) return out;
    }
  }
  return out;
}

function bitmap(blob: Blob) {
  return createImageBitmap(blob);
}

async function toJpeg(img: ImageBitmap) {
  const scale = Math.min(1, WIDTH / img.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return toBase64(canvas);
}

const toBase64 = (canvas: HTMLCanvasElement) => canvas.toDataURL('image/jpeg', 0.82).split(',')[1];
