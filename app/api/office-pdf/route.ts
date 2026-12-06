import { HttpError, requireUser, route } from '@/lib/auth';

// Forwards an Office file to the parser service, which converts it to PDF with LibreOffice. Used for
// files browsers can't read (PowerPoint 97-2003 .ppt/.pps, old Word .doc) and to render slides as
// pictures for diagram reading.
export const maxDuration = 300;

const DOCLING_URL = process.env.DOCLING_URL || 'http://127.0.0.1:5001';
const MAX_BYTES = 50 * 1024 * 1024;

export const POST = route(async (req: Request) => {
  await requireUser();
  const form = await req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) throw new HttpError(400, 'No file uploaded');
  if (file.size > MAX_BYTES) throw new HttpError(413, 'File is larger than 50 MB');

  const upstream = new FormData();
  upstream.append('file', file, file.name);
  let res: Response;
  try {
    res = await fetch(`${DOCLING_URL}/to-pdf`, { method: 'POST', body: upstream, signal: AbortSignal.timeout(240_000) });
  } catch {
    throw new HttpError(503, 'The parser service is not running, so this file can’t be converted. Start it (npm run parser or Docker), or save the file as PDF and upload that.');
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new HttpError(res.status === 413 || res.status === 415 ? res.status : 502, data?.detail ?? 'The file could not be converted');
  }
  return new Response(await res.arrayBuffer(), { headers: { 'Content-Type': 'application/pdf' } });
});
