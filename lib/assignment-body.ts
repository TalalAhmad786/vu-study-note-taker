import { z } from 'zod';

// Request bodies for /api/courses/[id]/assignments (create) and /api/assignments/[id] (edit).
// The original file travels as base64; Vercel accepts request bodies up to 4.5 MB.
export const MAX_FILE_CHARS = 4_200_000;

const range = {
  lecture_from: z.number().int().min(1).nullable(),
  lecture_to: z.number().int().min(1).nullable(),
};
const student = {
  student_name: z.string().trim().max(120).nullable(),
  student_id: z.string().trim().max(40).nullable(),
};

export const CreateAssignment = z.object({
  title: z.string().trim().min(1).max(200),
  file_name: z.string().max(300).nullable(),
  instructions: z.string().trim().min(1, 'The assignment has no text'),
  files: z.array(z.object({
    media_type: z.string().regex(/^(application\/pdf|image\/(png|jpeg|gif|webp))$/),
    data: z.string().regex(/^[A-Za-z0-9+/=]+$/),
  })).max(20).refine(fs => fs.reduce((s, f) => s + f.data.length, 0) <= MAX_FILE_CHARS, 'The attached file is too large'),
  ...range,
  ...student,
});

export const EditAssignment = z.object({
  title: z.string().trim().min(1).max(200),
  markdown: z.string(),
  ...range,
  ...student,
}).partial();
