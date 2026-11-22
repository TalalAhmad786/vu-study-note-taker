'use client';

// Word files often draw figures (game trees, flowcharts, ERDs) with Word shapes: ovals, boxes,
// text boxes and connector lines on a drawing canvas. Text extraction keeps only the scattered
// labels, so the figure itself is lost. This redraws each drawing as a PNG for Claude to look at,
// plus a plain list of the shapes with their positions so nothing depends on the picture alone.

export interface Drawing {
  png: string;      // base64
  layout: string;   // one line per shape
}

interface Shape {
  kind: 'ellipse' | 'rect' | 'roundRect' | 'line' | 'cross' | 'triangle' | 'diamond' | 'other';
  x: number; y: number; w: number; h: number;   // EMU, in drawing coordinates
  flipH: boolean; flipV: boolean;
  fill: string | null; stroke: string | null; arrow: boolean;
  text: string;
}

// Child coordinate space → parent: groups store their children in their own units.
type Map2 = (x: number, y: number) => [number, number];
const scaleOf = (m: Map2) => { const [a] = m(0, 0); const [b] = m(1, 0); return b - a; };
const scaleYOf = (m: Map2) => { const [, a] = m(0, 0); const [, b] = m(0, 1); return b - a; };

const kids = (el: Element, name?: string) => Array.from(el.children).filter(c => !name || c.localName === name);
const kid = (el: Element | undefined, name: string) => el ? kids(el, name)[0] : undefined;
const find = (el: Element, name: string): Element | undefined => {
  for (const c of Array.from(el.children)) {
    if (c.localName === name) return c;
    const deep = find(c, name);
    if (deep) return deep;
  }
};
const num = (el: Element | undefined, attr: string) => Number(el?.getAttribute(attr) ?? 0);

const PRESETS: Record<string, Shape['kind']> = {
  ellipse: 'ellipse', flowChartConnector: 'ellipse', rect: 'rect', flowChartProcess: 'rect', roundRect: 'roundRect',
  flowChartAlternateProcess: 'roundRect', line: 'line', straightConnector1: 'line', bentConnector2: 'line',
  bentConnector3: 'line', curvedConnector3: 'line', mathMultiply: 'cross', triangle: 'triangle',
  isoscelesTriangle: 'triangle', diamond: 'diamond', flowChartDecision: 'diamond',
};

function color(fill: Element | undefined): string | null {
  if (!fill) return null;
  if (fill.localName === 'noFill') return 'none';
  const rgb = find(fill, 'srgbClr')?.getAttribute('val');
  return rgb ? `#${rgb}` : null;
}

function shapeOf(sp: Element, map: Map2): Shape | null {
  const spPr = kid(sp, 'spPr');
  const xfrm = kid(spPr, 'xfrm');
  if (!spPr || !xfrm) return null;
  const off = kid(xfrm, 'off');
  const ext = kid(xfrm, 'ext');
  const [x, y] = map(num(off, 'x'), num(off, 'y'));
  const w = num(ext, 'cx') * scaleOf(map);
  const h = num(ext, 'cy') * scaleYOf(map);
  const prst = kid(spPr, 'prstGeom')?.getAttribute('prst') ?? (kid(spPr, 'custGeom') ? 'other' : 'rect');
  const ln = kid(spPr, 'ln');
  const style = kid(sp, 'style');
  const fillEl = kids(spPr).find(c => /^(solidFill|noFill|gradFill)$/.test(c.localName));
  const lnFill = ln && kids(ln).find(c => /^(solidFill|noFill)$/.test(c.localName));
  const text = Array.from(sp.getElementsByTagNameNS('*', 'p'))
    .map(p => Array.from(p.getElementsByTagNameNS('*', 't')).map(t => t.textContent ?? '').join(''))
    .filter(Boolean).join(' ').trim();
  const kind = PRESETS[prst] ?? 'other';
  return {
    kind, x, y, w, h,
    flipH: xfrm.getAttribute('flipH') === '1', flipV: xfrm.getAttribute('flipV') === '1',
    // Shapes styled by the theme (no explicit fill) are drawn light, so labels stay readable.
    fill: color(fillEl) ?? (kind === 'line' ? 'none' : style ? '#DDEBF7' : 'none'),
    stroke: color(lnFill) ?? '#1F3864',
    arrow: !!ln && kids(ln).some(c => (c.localName === 'tailEnd' || c.localName === 'headEnd') && (c.getAttribute('type') ?? 'none') !== 'none'),
    text,
  };
}

function collect(parent: Element, map: Map2, out: Shape[]) {
  for (const c of kids(parent)) {
    if (c.localName === 'wsp' || c.localName === 'cxnSp' || c.localName === 'sp') {
      const s = shapeOf(c, map);
      if (s) out.push(s);
    } else if (c.localName === 'grpSp' || c.localName === 'wgp') {
      const x = kid(kid(c, 'grpSpPr'), 'xfrm');
      const off = kid(x, 'off'), ext = kid(x, 'ext'), chOff = kid(x, 'chOff'), chExt = kid(x, 'chExt');
      const sx = num(chExt, 'cx') ? num(ext, 'cx') / num(chExt, 'cx') : 1;
      const sy = num(chExt, 'cy') ? num(ext, 'cy') / num(chExt, 'cy') : 1;
      const inner: Map2 = (px, py) => map(num(off, 'x') + (px - num(chOff, 'x')) * sx, num(off, 'y') + (py - num(chOff, 'y')) * sy);
      collect(c, inner, out);
    }
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));

// Word measures in EMU (914400 per inch). Browsers cap font sizes far below that scale, so the
// drawing is converted to a 1000-unit-wide space before it is drawn.
function svgFor(raw: Shape[], rawW: number, rawH: number) {
  const k = 1000 / rawW;
  const shapes = raw.map(s => ({ ...s, x: s.x * k, y: s.y * k, w: s.w * k, h: s.h * k }));
  const W = 1000, H = rawH * k;
  const font = Math.max(W, H) / 40;
  const sw = Math.max(W, H) / 400;
  const body = shapes.map(s => {
    const paint = `fill="${s.fill === 'none' ? 'none' : s.fill}" stroke="${s.stroke === 'none' ? 'none' : s.stroke}" stroke-width="${sw}"`;
    let g = '';
    switch (s.kind) {
      case 'ellipse': g = `<ellipse cx="${s.x + s.w / 2}" cy="${s.y + s.h / 2}" rx="${s.w / 2}" ry="${s.h / 2}" ${paint}/>`; break;
      case 'line': {
        const [x1, x2] = s.flipH ? [s.x + s.w, s.x] : [s.x, s.x + s.w];
        const [y1, y2] = s.flipV ? [s.y + s.h, s.y] : [s.y, s.y + s.h];
        g = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${s.stroke === 'none' ? '#1F3864' : s.stroke}" stroke-width="${sw}"${s.arrow ? ' marker-end="url(#arrow)"' : ''}/>`;
        break;
      }
      case 'cross': g = `<path d="M${s.x} ${s.y}L${s.x + s.w} ${s.y + s.h}M${s.x + s.w} ${s.y}L${s.x} ${s.y + s.h}" stroke="#C00000" stroke-width="${sw * 3}"/>`; break;
      case 'triangle': g = `<polygon points="${s.x + s.w / 2},${s.y} ${s.x + s.w},${s.y + s.h} ${s.x},${s.y + s.h}" ${paint}/>`; break;
      case 'diamond': g = `<polygon points="${s.x + s.w / 2},${s.y} ${s.x + s.w},${s.y + s.h / 2} ${s.x + s.w / 2},${s.y + s.h} ${s.x},${s.y + s.h / 2}" ${paint}/>`; break;
      default: g = `<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" rx="${s.kind === 'roundRect' ? Math.min(s.w, s.h) / 6 : 0}" ${paint}/>`;
    }
    const label = s.text
      ? `<text x="${s.x + s.w / 2}" y="${s.y + s.h / 2}" font-size="${font}" font-family="Arial" text-anchor="middle" dominant-baseline="central" fill="#000">${esc(s.text)}</text>`
      : '';
    return g + label;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">` +
    `<defs><marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#1F3864"/></marker></defs>` +
    `<rect width="${W}" height="${H}" fill="#fff"/>${body}</svg>`;
}

async function toPng(svg: string, W: number, H: number) {
  const scale = 1400 / W;   // pixels per drawing unit; the picture is 1400 px wide
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('drawing')); img.src = url; });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(W * scale);
    canvas.height = Math.round(H * scale);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png').split(',')[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}

function layoutText(shapes: Shape[], W: number, H: number) {
  const p = (v: number, of: number) => Math.round((1000 * v) / of);
  return shapes.map(s => {
    if (s.kind === 'line') {
      const [x1, x2] = s.flipH ? [s.x + s.w, s.x] : [s.x, s.x + s.w];
      const [y1, y2] = s.flipV ? [s.y + s.h, s.y] : [s.y, s.y + s.h];
      return `line from (${p(x1, W)},${p(y1, H)}) to (${p(x2, W)},${p(y2, H)})${s.arrow ? ' with arrow' : ''}${s.text ? ` "${s.text}"` : ''}`;
    }
    const name = s.kind === 'cross' ? 'X mark' : s.kind === 'roundRect' ? 'rounded box' : s.kind === 'rect' ? 'box' : s.kind;
    return `${name} at centre (${p(s.x + s.w / 2, W)},${p(s.y + s.h / 2, H)})${s.text ? ` labelled "${s.text}"` : ''}`;
  }).join('\n');
}

export async function docxDrawings(documentXml: string): Promise<Drawing[]> {
  const doc = new DOMParser().parseFromString(documentXml, 'application/xml');
  const out: Drawing[] = [];
  const frames = [...Array.from(doc.getElementsByTagNameNS('*', 'inline')), ...Array.from(doc.getElementsByTagNameNS('*', 'anchor'))]
    .filter(f => f.namespaceURI?.includes('wordprocessingDrawing'));
  for (const frame of frames) {
    const data = find(frame, 'graphicData');
    const root = data && kids(data)[0];
    if (!root || root.localName === 'pic') continue;   // ordinary pictures come through as images already
    const ext = kid(frame, 'extent');
    let W = num(ext, 'cx'), H = num(ext, 'cy');
    const shapes: Shape[] = [];
    if (root.localName === 'wpc') collect(root, (x, y) => [x, y], shapes);
    else if (root.localName === 'wgp') {
      const x = kid(kid(root, 'grpSpPr'), 'xfrm');
      const chOff = kid(x, 'chOff'), chExt = kid(x, 'chExt');
      const sx = num(chExt, 'cx') ? W / num(chExt, 'cx') : 1, sy = num(chExt, 'cy') ? H / num(chExt, 'cy') : 1;
      collect(root, (px, py) => [(px - num(chOff, 'x')) * sx, (py - num(chOff, 'y')) * sy], shapes);
    } else if (root.localName === 'wsp') {
      const s = shapeOf(root, (x, y) => [x, y]);
      if (s) shapes.push({ ...s, x: 0, y: 0 });
    }
    // Shapes outside an inline frame's extent still belong to it; widen the picture to fit them.
    for (const s of shapes) { W = Math.max(W, s.x + s.w); H = Math.max(H, s.y + s.h); }
    if (shapes.length < 2 || !W || !H) continue;
    try {
      out.push({ png: await toPng(svgFor(shapes, W, H), W, H), layout: layoutText(shapes, W, H) });
    } catch {
      out.push({ png: '', layout: layoutText(shapes, W, H) });
    }
  }
  return out;
}
