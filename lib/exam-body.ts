import { z } from 'zod';

export const ExamBody = z.object({
  kind: z.enum(['midterm', 'final', 'custom']),
  title: z.string().trim().min(1).max(80),
  lecture_from: z.number().int().min(1),
  lecture_to: z.number().int().min(1),
  exam_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
}).refine(e => e.lecture_from <= e.lecture_to, { message: '"From" must not be after "to"', path: ['lecture_to'] });
