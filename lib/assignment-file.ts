'use client';

import { extractFile, type ParserMode, type Progress } from '@/lib/extract';
import { MAX_FILE_CHARS } from '@/lib/assignment-body';
import { docxDrawings } from '@/lib/docx-drawings';
import type { AssignmentFile } from '@/lib/types';

// Reads an uploaded assignment. The text is extracted as for any upload; the original PDF, or the
// images inside a Word file, are kept too so Claude can see figures, tables and diagrams.

export const ASSIGNMENT_ACCEPT = '.pdf,.docx';
const IMAGE_TYPES = /^image\/(png|jpeg|gif|webp)$/;

export interface ReadAssignment {
  instructions: string;
  files: AssignmentFile[];
  warnings: string[];
}

const toBase64 = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

export async function readAssignment(file: File, mode: ParserMode, onProgress: Progress): Promise<ReadAssignment> {
  const ext = file.name.toLowerCase().split('.').pop();
  if (ext !== 'pdf' && ext !== 'docx') throw new Error('Upload the assignment as a PDF or Word (.docx) file.');
  const { text: extracted, warnings } = await extractFile(file, onProgress, mode);
  let text = extracted;
  const files: AssignmentFile[] = [];

  if (ext === 'pdf') {
    const data = await toBase64(file);
    if (data.length <= MAX_FILE_CHARS) files.push({ media_type: 'application/pdf', data });
    else warnings.push('The PDF is too large to attach, so Claude reads only its text. Check that figures and tables were described.');
  } else {
    onProgress('Reading pictures in the Word file…');
    const mammoth = await import('mammoth');
    const { value: html } = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
    let total = 0;
    let skipped = 0;
    for (const m of html.matchAll(/<img[^>]+src="data:([^;]+);base64,([^"]+)"/g)) {
      if (!IMAGE_TYPES.test(m[1]) || files.length >= 20 || total + m[2].length > MAX_FILE_CHARS) { skipped++; continue; }
      files.push({ media_type: m[1], data: m[2] });
      total += m[2].length;
    }
    // Figures drawn with Word shapes: redrawn as pictures, with their shapes listed as text.
    onProgress('Redrawing figures made with Word shapes…');
    const { default: JSZip } = await import('jszip');
    const xml = await (await JSZip.loadAsync(await file.arrayBuffer())).file('word/document.xml')?.async('text');
    const drawings = xml ? await docxDrawings(xml) : [];
    drawings.forEach((d, i) => {
      if (d.png && files.length < 20 && total + d.png.length <= MAX_FILE_CHARS) {
        files.push({ media_type: 'image/png', data: d.png });
        total += d.png.length;
      }
      text += `\n\n[Figure ${i + 1}, drawn with Word shapes${d.png ? ' and attached as a picture' : ''}. Its shapes, with positions on a 0-1000 grid (x to the right, y downwards); lines connect the shapes at their ends:]\n${d.layout}`;
    });
    if (drawings.length) warnings.push(`${drawings.length} figure(s) drawn with Word shapes were redrawn for Claude. Open the text below to check them.`);
    if (skipped) warnings.push(`${skipped} picture(s) in the Word file could not be attached (unsupported type or too large). Describe them in the text if they matter.`);
  }
  if (!text.trim() && !files.length) throw new Error('No text could be read from this file.');
  return { instructions: text.trim() || '(The assignment is in the attached file.)', files, warnings };
}
